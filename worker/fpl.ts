// FPL Draft accounts: a manager connects theirs once, through the Premier League's own sign-in
// (OpenID Connect, this relay a confidential client with PKCE), and can then make their moves from
// the page. Only this relay ever holds FPL's tokens, encrypted, in one SQLite-backed Durable Object;
// the page holds a session token of ours, as the betting does, and never sees FPL's.
//
//   GET  /fpl/status               → FplStatus               whether connecting is possible yet
//   POST /fpl/connect              → { url }                 where to sign in (the provider's page)
//   GET  /fpl/callback?code&state                             the provider's way back: on to the page,
//                                                              with a one-time code for a session
//   POST /fpl/session {"code"}     → { token, account }      that code for this device's session
//   GET  /fpl/me                   → { account }             the account connected, if it still is
//   GET  /fpl/pending              → FplPending              its moves still to go through
//   POST /fpl/action  FplAction    → FplResult               a move (shared/fpl-actions.ts)
//   POST /fpl/disconnect                                      the account forgotten, its token revoked
//
// Until the Premier League registers this app (FPL_ISSUER, FPL_CLIENT_ID and the secrets), status
// says it isn't available and everything else answers 503. With FPL_MOCK=1 (worker/.dev.vars
// only), the provider and FPL Draft are the relay's own stand-ins (fpl-mock.ts).

import type { Data } from '../src/shared/data.ts';
import { FplAction, type FplAccount, type FplResult, type FplStatus } from '../src/shared/fpl-actions.ts';
import { actionSummary, DraftError, liveDraftApi, mockDraftApi, NotYetAvailable, problemWith, type DraftApi } from './fpl-draft.ts';
import {
  authorizeUrl,
  discover,
  exchangeCode,
  OidcError,
  open,
  randomString,
  refresh,
  revoke,
  seal,
  sha256,
  tokenKey,
  verifyIdToken,
  type Discovery,
  type OidcConfig,
  type Tokens,
} from './fpl-oidc.ts';
import { Site } from './site.ts';

export interface FplEnv {
  /** The accounts' Durable Object (wrangler.toml). */
  FPL?: DurableObjectNamespace;
  /** The identity provider (its issuer), and this app as registered with it. */
  FPL_ISSUER?: string;
  FPL_CLIENT_ID?: string;
  /** Secrets: the client's, and 32 random bytes (base64) that encrypt FPL's tokens at rest. */
  FPL_CLIENT_SECRET?: string;
  FPL_TOKEN_KEY?: string;
  /** This relay's /fpl/callback, as registered. */
  FPL_REDIRECT_URI?: string;
  FPL_SCOPES?: string;
  /** FPL Draft's API, and the page to send managers back to. */
  FPL_API?: string;
  FPL_APP_URL?: string;
  /** "1" for the stand-ins (fpl-mock.ts), and only with an issuer that is theirs. */
  FPL_MOCK?: string;
  /** The site, whose data.json says who is in the league and names the players in a move. */
  SITE_URL?: string;
}

const MAX_BODY = 4096;
const PENDING_MS = 10 * 60 * 1000; // to sign in and come back
const HANDOFF_MS = 2 * 60 * 1000; // for the page to take its session
const SESSIONS = 10; // devices an account stays connected on
const CONNECTS_A_WINDOW = 60; // sign-ins started in PENDING_MS, far beyond this league's
const EARLY_MS = 60_000; // an access token is refreshed this long before it runs out
const ROUTES = /^\/fpl\/(status|connect|callback|session|me|pending|action|disconnect)$/;

const isMock = (env: FplEnv) => env.FPL_MOCK === '1';

/** Whether everything connecting needs is set, and the stand-ins only ever with their own provider. */
export function fplStatus(env: FplEnv): FplStatus {
  const set = Boolean(
    env.FPL &&
    env.FPL_ISSUER &&
    env.FPL_CLIENT_ID &&
    env.FPL_CLIENT_SECRET &&
    env.FPL_TOKEN_KEY &&
    env.FPL_REDIRECT_URI &&
    env.FPL_API &&
    env.FPL_APP_URL,
  );
  const mockIssuer = /\/fpl-mock\/as$/.test(env.FPL_ISSUER ?? '');
  return { available: set && isMock(env) === mockIssuer, mock: isMock(env) };
}

/** The relay's side: the address, the size, and whether it's on at all; the rest is the Durable Object's. */
export async function fplRoute(request: Request, env: FplEnv, url: URL, cors: Record<string, string>): Promise<Response> {
  const headers = { ...cors, 'Cache-Control': 'no-store' };
  if (!ROUTES.test(url.pathname)) return new Response('Not found', { status: 404, headers });
  const status = fplStatus(env);
  if (url.pathname === '/fpl/status') return Response.json(status, { headers });
  if (!status.available) return Response.json({ error: 'Connecting an FPL Draft account isn’t available yet' }, { status: 503, headers });
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY) return new Response('Too large', { status: 413, headers });
  const body = request.method === 'POST' ? await request.text() : undefined;
  if (body && body.length > MAX_BODY) return new Response('Too large', { status: 413, headers });
  const stub = env.FPL!.get(env.FPL!.idFromName('accounts'));
  const auth = request.headers.get('Authorization');
  // `manual`: the callback's redirect is the page's to follow, not the relay's (stubs follow them by default).
  const res = await stub.fetch(`https://accounts${url.pathname}${url.search}`, {
    method: request.method,
    body,
    headers: auth ? { Authorization: auth } : {},
    redirect: 'manual',
  });
  // The callback is a redirect on to the page; the rest is JSON for it.
  if (res.status === 302)
    return new Response(null, { status: 302, headers: { Location: res.headers.get('Location')!, 'Cache-Control': 'no-store' } });
  return new Response(res.body, { status: res.status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

type Row = Record<string, string | number | null>;
interface Connection {
  id: number;
  subject: string;
  entry: number;
  name: string;
  access: string | null;
  refresh: string | null;
  expires: number;
  created: number;
  status: 'connected' | 'reconnect';
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Signing in has to be done again: FPL no longer takes this account's tokens. */
class Reconnect extends Error {}

export class FplAccounts {
  private readonly sql: SqlStorage;
  private readonly env: FplEnv;
  private readonly site: Site<Data>;
  private discovery: Discovery | undefined;
  private key: Promise<CryptoKey> | undefined;
  /** For tests: the time. */
  now = () => Date.now();

  constructor(state: SqlDurableObjectState, env: FplEnv) {
    this.sql = state.storage.sql;
    this.env = env;
    this.site = new Site(env.SITE_URL);
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS pending (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, nonce TEXT NOT NULL, created INTEGER NOT NULL)',
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS connections (id INTEGER PRIMARY KEY, subject TEXT NOT NULL UNIQUE, entry INTEGER NOT NULL, name TEXT NOT NULL, access TEXT, refresh TEXT, expires INTEGER NOT NULL, created INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'connected')",
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, connection INTEGER NOT NULL, created INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS handoffs (hash TEXT PRIMARY KEY, connection INTEGER NOT NULL, created INTEGER NOT NULL)');
  }

  private config(): OidcConfig {
    const e = this.env;
    return {
      issuer: e.FPL_ISSUER!,
      clientId: e.FPL_CLIENT_ID!,
      clientSecret: e.FPL_CLIENT_SECRET!,
      redirectUri: e.FPL_REDIRECT_URI!,
      scopes: e.FPL_SCOPES ?? 'openid profile offline_access',
    };
  }

  private async provider() {
    this.discovery ??= await discover(this.env.FPL_ISSUER!);
    return this.discovery;
  }

  private sealKey() {
    this.key ??= tokenKey(this.env.FPL_TOKEN_KEY!);
    return this.key;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/fpl\//, '');
    const body = request.method === 'POST' ? await request.text() : undefined;
    try {
      if (route === 'connect' && body !== undefined) return await this.connect();
      if (route === 'callback') return await this.callback(url.searchParams);
      if (route === 'session' && body !== undefined) return await this.session(body);
      const conn = await this.connectionOf(request);
      if (!conn) return fail(401, 'Connect your FPL Draft account first');
      if (route === 'me') return Response.json({ account: this.account(conn) });
      if (route === 'disconnect' && body !== undefined) return await this.disconnect(conn);
      if (route === 'pending') return Response.json(await this.withApi(conn, (api) => api.pending(conn.entry)));
      if (route === 'action' && body !== undefined) return await this.action(conn, body);
      return fail(404, 'Not found');
    } catch (e) {
      if (e instanceof Reconnect) return fail(409, 'FPL Draft wants you to sign in again: connect your account once more');
      if (e instanceof NotYetAvailable) return fail(501, e.message);
      // FPL Draft turning a move down is the move's fault (422); its being down, a bad gateway.
      if (e instanceof DraftError) return fail(e.status === 401 ? 409 : e.status < 500 ? 422 : 502, e.message);
      if (e instanceof OidcError) return fail(502, e.message);
      throw e;
    }
  }

  private async connect(): Promise<Response> {
    const now = this.now();
    this.sql.exec('DELETE FROM pending WHERE created < ?', now - PENDING_MS);
    this.sql.exec('DELETE FROM handoffs WHERE created < ?', now - HANDOFF_MS);
    if (Number(this.sql.exec<Row>('SELECT COUNT(*) AS n FROM pending').one().n) >= CONNECTS_A_WINDOW)
      return fail(429, 'Too many sign-ins just now: try again in a while');
    const p = { state: randomString(), nonce: randomString(), verifier: randomString(48) };
    this.sql.exec('INSERT INTO pending (state, verifier, nonce, created) VALUES (?, ?, ?, ?)', p.state, p.verifier, p.nonce, now);
    return Response.json({ url: await authorizeUrl(await this.provider(), this.config(), p) });
  }

  // Back from signing in: on to the page's Account page with a one-time code for a session, or
  // with why it didn't work. Nothing of FPL's goes to the page.
  private async callback(q: URLSearchParams): Promise<Response> {
    const back = (path: string) => new Response(null, { status: 302, headers: { Location: `${this.env.FPL_APP_URL}#/account/${path}` } });
    const row = this.sql.exec<Row>('SELECT verifier, nonce, created FROM pending WHERE state = ?', q.get('state') ?? '').toArray()[0];
    this.sql.exec('DELETE FROM pending WHERE state = ?', q.get('state') ?? '');
    if (q.get('error')) return back(`fpl-error/${q.get('error') === 'access_denied' ? 'cancelled' : 'refused'}`);
    if (!row || Number(row.created) < this.now() - PENDING_MS || !q.get('code')) return back('fpl-error/expired');
    const d = await this.provider();
    const c = this.config();
    let tokens: Tokens;
    let subject: string;
    try {
      tokens = await exchangeCode(d, c, q.get('code')!, String(row.verifier));
      if (!tokens.id_token) return back('fpl-error/refused');
      subject = (await verifyIdToken(tokens.id_token, d, c, String(row.nonce), this.now())).sub;
    } catch {
      return back('fpl-error/refused');
    }
    let who: { entry: number; name: string };
    try {
      who = await this.api(tokens.access_token).identity();
    } catch {
      return back('fpl-error/no-team');
    }
    // Only the managers of this league: the site is theirs.
    const data = await this.site.get(this.now());
    if (!data?.managers.some((m) => m.id === who.entry)) return back('fpl-error/not-in-league');
    const id = await this.keep(subject, who, tokens);
    const code = randomString();
    this.sql.exec('INSERT INTO handoffs (hash, connection, created) VALUES (?, ?, ?)', await sha256(code), id, this.now());
    return back(`fpl/${code}`);
  }

  // The connection for this FPL account, made or renewed, with its tokens sealed.
  private async keep(subject: string, who: { entry: number; name: string }, t: Tokens): Promise<number> {
    const now = this.now();
    const key = await this.sealKey();
    const access = await seal(key, t.access_token, `access:${subject}`);
    const refreshed = t.refresh_token ? await seal(key, t.refresh_token, `refresh:${subject}`) : null;
    const expires = now + (t.expires_in ?? 300) * 1000;
    this.sql.exec(
      "INSERT INTO connections (subject, entry, name, access, refresh, expires, created, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'connected') ON CONFLICT(subject) DO UPDATE SET entry = excluded.entry, name = excluded.name, access = excluded.access, refresh = excluded.refresh, expires = excluded.expires, status = 'connected'",
      subject,
      who.entry,
      who.name,
      access,
      refreshed,
      expires,
      now,
    );
    return Number(this.sql.exec<Row>('SELECT id FROM connections WHERE subject = ?', subject).one().id);
  }

  private async session(body: string): Promise<Response> {
    let code: unknown;
    try {
      ({ code } = JSON.parse(body) as Record<string, unknown>);
    } catch {
      code = undefined;
    }
    if (typeof code !== 'string') return fail(400, 'Expected {"code"}');
    const hash = await sha256(code);
    const row = this.sql.exec<Row>('SELECT connection, created FROM handoffs WHERE hash = ?', hash).toArray()[0];
    this.sql.exec('DELETE FROM handoffs WHERE hash = ?', hash);
    if (!row || Number(row.created) < this.now() - HANDOFF_MS) return fail(400, 'That link has run out: connect again');
    const connection = Number(row.connection);
    const token = randomString();
    this.sql.exec('INSERT INTO sessions (hash, connection, created) VALUES (?, ?, ?)', await sha256(token), connection, this.now());
    // The oldest devices are let go past SESSIONS.
    this.sql.exec(
      'DELETE FROM sessions WHERE connection = ? AND hash NOT IN (SELECT hash FROM sessions WHERE connection = ? ORDER BY created DESC LIMIT ?)',
      connection,
      connection,
      SESSIONS,
    );
    return Response.json({ token, account: this.account(this.byId(connection)!) });
  }

  private byId(id: number): Connection | undefined {
    return this.sql.exec<Row>('SELECT * FROM connections WHERE id = ?', id).toArray()[0] as unknown as Connection | undefined;
  }

  private async connectionOf(request: Request): Promise<Connection | undefined> {
    const token = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!token) return undefined;
    const row = this.sql.exec<Row>('SELECT connection FROM sessions WHERE hash = ?', await sha256(token)).toArray()[0];
    return row ? this.byId(Number(row.connection)) : undefined;
  }

  private account(c: Connection): FplAccount {
    return { entry: c.entry, name: c.name, connectedAt: c.created, status: c.status, mock: isMock(this.env) };
  }

  private api(token: string): DraftApi {
    return isMock(this.env) ? mockDraftApi(this.env.FPL_API!, token) : liveDraftApi(this.env.FPL_API!, token);
  }

  // A good access token: the one held while it has a minute left, else a refreshed one (the new
  // refresh token kept in place of the old, as providers rotate them). A refresh turned down means
  // signing in again.
  private async accessToken(c: Connection, force = false): Promise<string> {
    if (c.status !== 'connected' || !c.access) throw new Reconnect();
    const key = await this.sealKey();
    if (!force && c.expires > this.now() + EARLY_MS) return open(key, c.access, `access:${c.subject}`);
    if (!c.refresh) throw this.lapse(c);
    let t: Tokens;
    try {
      t = await refresh(await this.provider(), this.config(), await open(key, c.refresh, `refresh:${c.subject}`));
    } catch (e) {
      if (e instanceof OidcError && e.code === 'invalid_grant') throw this.lapse(c);
      throw e;
    }
    await this.keep(
      c.subject,
      { entry: c.entry, name: c.name },
      { ...t, refresh_token: t.refresh_token ?? (await open(key, c.refresh, `refresh:${c.subject}`)) },
    );
    return t.access_token;
  }

  // FPL no longer takes this account's sign-in: its tokens forgotten, and the page told to connect again.
  private lapse(c: Connection) {
    this.sql.exec("UPDATE connections SET status = 'reconnect', access = NULL, refresh = NULL WHERE id = ?", c.id);
    return new Reconnect();
  }

  // A call to FPL Draft with a good token, tried once more with a fresh one should it say the token's gone.
  private async withApi<T>(c: Connection, use: (api: DraftApi) => Promise<T>): Promise<T> {
    try {
      return await use(this.api(await this.accessToken(c)));
    } catch (e) {
      if (!(e instanceof DraftError && e.status === 401)) throw e;
      return use(this.api(await this.accessToken(this.byId(c.id)!, true)));
    }
  }

  private async action(c: Connection, body: string): Promise<Response> {
    let parsed: ReturnType<typeof FplAction.safeParse>;
    try {
      parsed = FplAction.safeParse(JSON.parse(body));
    } catch {
      return fail(400, 'Not a move');
    }
    if (!parsed.success) return fail(400, 'Not a move');
    const problem = problemWith(parsed.data, c.entry);
    if (problem) return fail(400, problem);
    const data = await this.site.get(this.now());
    const describe = (a: FplAction) =>
      actionSummary(
        a,
        (pid) => data?.players[pid]?.name ?? `player ${pid}`,
        (id) => data?.managers.find((m) => m.id === id)?.team ?? `team ${id}`,
      );
    const result: FplResult = await this.withApi(c, (api) => api.perform(c.entry, parsed.data, describe));
    return Response.json(result);
  }

  // Forgotten here, and its refresh token revoked with the provider so it's ended there too.
  private async disconnect(c: Connection): Promise<Response> {
    if (c.refresh) {
      const token = await open(await this.sealKey(), c.refresh, `refresh:${c.subject}`).catch(() => null);
      if (token) await revoke(await this.provider(), this.config(), token);
    }
    this.sql.exec('DELETE FROM sessions WHERE connection = ?', c.id);
    this.sql.exec('DELETE FROM handoffs WHERE connection = ?', c.id);
    this.sql.exec('DELETE FROM connections WHERE id = ?', c.id);
    return Response.json({});
  }
}
