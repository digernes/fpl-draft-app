// A stand-in for the Premier League's identity provider and for FPL Draft's API, for building and
// testing the FPL Draft accounts (fpl.ts) without the real ones: only when FPL_MOCK is "1", which
// worker/.dev.vars sets for `wrangler dev` and the live relay never has. It says on every page that
// it isn't the Premier League, and nothing it does reaches FPL Draft.
//
//   /fpl-mock/as/…    OpenID Connect: discovery, a sign-in page that picks one of the league's
//                     managers, the code (with PKCE) and refresh-token exchanges, ID tokens signed
//                     with the client secret (HS256), and revoking
//   /fpl-mock/api/…   FPL Draft's account endpoints as fpl-draft.ts's mock calls them, kept in memory

import { base64url, randomString, sha256 } from './fpl-oidc.ts';

export interface MockEnv {
  FPL_MOCK?: string;
  FPL_CLIENT_ID?: string;
  FPL_CLIENT_SECRET?: string;
  /** The site, whose data.json names the league's managers to sign in as. */
  SITE_URL?: string;
}

/** How long the mock's access tokens last: short, so refreshing gets tried. */
export const MOCK_ACCESS_SECONDS = 120;

interface Grant {
  entry: number;
  name: string;
  clientId: string;
  redirectUri: string;
  challenge: string;
  nonce: string;
  expires: number;
}

/** Everything the mock remembers, by isolate (a `wrangler dev` has one). */
export const mockState = {
  codes: new Map<string, Grant>(),
  access: new Map<string, { entry: number; expires: number }>(),
  refresh: new Map<string, { entry: number; name: string }>(),
  claims: new Map<number, { in: number; out: number }[]>(),
  trades: [] as { id: number; from: number; to: number; give: number[]; get: number[] }[],
  moves: [] as { entry: number; kind: string; body: unknown }[],
};

const html = (body: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test sign-in</title><style>body{font:16px system-ui;max-width:28rem;margin:2rem auto;padding:0 1rem}a.b{display:block;padding:.8rem 1rem;margin:.5rem 0;border:1px solid #ccc;border-radius:.6rem;color:inherit;text-decoration:none}.warn{background:#fff3cd;padding:.8rem;border-radius:.6rem}</style>${body}`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function hs256(payload: object, secret: string) {
  const enc = new TextEncoder();
  const head = base64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = base64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${head}.${body}.${base64url(await crypto.subtle.sign('HMAC', key, enc.encode(`${head}.${body}`)))}`;
}

// The league's managers, from the site's data.json; one made-up one where it can't be read.
async function managers(env: MockEnv): Promise<{ id: number; first: string; team: string }[]> {
  try {
    const res = await fetch(`${env.SITE_URL}/data.json`);
    const d = (await res.json()) as { managers: { id: number; first: string; team: string }[] };
    if (d.managers?.length) return d.managers;
  } catch {
    // The made-up one below.
  }
  return [{ id: 1, first: 'Test', team: 'Test team' }];
}

/** The mock's answer to a request under /fpl-mock/, or null when it isn't one (or the mock is off). */
export async function mockRoute(request: Request, env: MockEnv, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url);
  if (env.FPL_MOCK !== '1' || !url.pathname.startsWith('/fpl-mock/')) return null;
  const issuer = `${url.origin}/fpl-mock/as`;
  const path = url.pathname.slice('/fpl-mock'.length);
  const q = url.searchParams;

  if (path === '/as/.well-known/openid-configuration')
    return json({
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      revocation_endpoint: `${issuer}/revoke`,
      scopes_supported: ['openid', 'profile', 'offline_access'],
      code_challenge_methods_supported: ['S256'],
      id_token_signing_alg_values_supported: ['HS256'],
    });

  if (path === '/as/authorize') {
    if (q.get('client_id') !== env.FPL_CLIENT_ID || q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256')
      return html('<p>Unknown client, or not a PKCE code request.</p>');
    const back = (extra: Record<string, string>) =>
      `${q.get('redirect_uri')}?${new URLSearchParams({ ...extra, state: q.get('state') ?? '' })}`;
    const pick = (await managers(env)).map((m) => {
      const to = new URL(`${issuer}/approve`);
      for (const key of ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge']) to.searchParams.set(key, q.get(key) ?? '');
      to.searchParams.set('entry', String(m.id));
      to.searchParams.set('name', m.first);
      return `<a class="b" href="${esc(to.toString())}">${esc(m.first)} · ${esc(m.team)}</a>`;
    });
    return html(
      `<p class="warn"><b>Test identity provider.</b> This is not the Premier League and not your FPL account: it stands in for them while the app is built.</p><h1>Sign in as</h1>${pick.join('')}<p><a href="${esc(back({ error: 'access_denied' }))}">Cancel</a></p>`,
    );
  }

  if (path === '/as/approve') {
    const code = randomString();
    mockState.codes.set(code, {
      entry: Number(q.get('entry')),
      name: q.get('name') ?? '',
      clientId: q.get('client_id') ?? '',
      redirectUri: q.get('redirect_uri') ?? '',
      challenge: q.get('code_challenge') ?? '',
      nonce: q.get('nonce') ?? '',
      expires: now + 60_000,
    });
    return Response.redirect(`${q.get('redirect_uri')}?${new URLSearchParams({ code, state: q.get('state') ?? '' })}`, 302);
  }

  if (path === '/as/token' && request.method === 'POST') {
    const basic = request.headers.get('Authorization') ?? '';
    if (basic !== `Basic ${btoa(`${encodeURIComponent(env.FPL_CLIENT_ID ?? '')}:${encodeURIComponent(env.FPL_CLIENT_SECRET ?? '')}`)}`)
      return json({ error: 'invalid_client' }, 401);
    const form = new URLSearchParams(await request.text());
    let who: { entry: number; name: string; nonce?: string };
    if (form.get('grant_type') === 'authorization_code') {
      const grant = mockState.codes.get(form.get('code') ?? '');
      mockState.codes.delete(form.get('code') ?? '');
      if (
        !grant ||
        grant.expires < now ||
        grant.redirectUri !== form.get('redirect_uri') ||
        grant.challenge !== (await sha256(form.get('code_verifier') ?? ''))
      )
        return json({ error: 'invalid_grant' }, 400);
      who = grant;
    } else if (form.get('grant_type') === 'refresh_token') {
      const held = mockState.refresh.get(form.get('refresh_token') ?? '');
      if (!held) return json({ error: 'invalid_grant' }, 400);
      mockState.refresh.delete(form.get('refresh_token') ?? ''); // rotated, as a careful provider does
      who = held;
    } else return json({ error: 'unsupported_grant_type' }, 400);
    const access = randomString();
    const refresh = randomString();
    mockState.access.set(access, { entry: who.entry, expires: now + MOCK_ACCESS_SECONDS * 1000 });
    mockState.refresh.set(refresh, { entry: who.entry, name: who.name });
    const claims = {
      iss: issuer,
      sub: `test-${who.entry}`,
      aud: env.FPL_CLIENT_ID,
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + 300,
      name: who.name,
      ...(who.nonce ? { nonce: who.nonce } : {}),
    };
    return json({
      access_token: access,
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: MOCK_ACCESS_SECONDS,
      ...(form.get('grant_type') === 'authorization_code' ? { id_token: await hs256(claims, env.FPL_CLIENT_SECRET ?? '') } : {}),
    });
  }

  if (path === '/as/revoke' && request.method === 'POST') {
    mockState.refresh.delete(new URLSearchParams(await request.text()).get('token') ?? '');
    return new Response(null, { status: 200 });
  }

  if (path.startsWith('/api/')) return mockApi(request, path.slice(4), now);
  return json({ error: 'not_found' }, 404);
}

// FPL Draft's account endpoints, as fpl-draft.ts's mock calls them.
async function mockApi(request: Request, path: string, now: number): Promise<Response> {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const held = mockState.access.get(token);
  if (!held || held.expires < now) return json({ error: 'Not signed in' }, 401);
  const body = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
  if (path === '/bootstrap-dynamic') {
    const name = [...mockState.refresh.values()].find((r) => r.entry === held.entry)?.name ?? '';
    return json({ player: { entry: held.entry, first_name: name }, entries: [held.entry] });
  }
  const own = path.match(/^\/(?:draft\/)?entry\/(\d+)\/(.+)$/);
  if (!own || Number(own[1]) !== held.entry) return json({ error: 'Not your team' }, 403);
  const [, , rest] = own;
  const record = (kind: string) => mockState.moves.push({ entry: held.entry, kind, body });
  const mine = mockState.trades.filter((t) => t.from === held.entry || t.to === held.entry);
  if (rest === 'waivers' && request.method === 'GET') return json({ claims: mockState.claims.get(held.entry) ?? [] });
  if (rest === 'waivers') {
    mockState.claims.set(held.entry, (body.claims as { in: number; out: number }[]) ?? []);
    record('waivers');
    return json({ claims: mockState.claims.get(held.entry) });
  }
  if (rest === 'free-agency') return (record('free-agency'), json({}));
  if (rest === 'my-team') return (record('my-team'), json({}));
  if (rest === 'trades/current') return json({ trades: mine });
  if (rest === 'trades/') {
    const trade = {
      id: mockState.trades.length + 1,
      from: held.entry,
      to: Number(body.to),
      give: body.give as number[],
      get: body.get as number[],
    };
    mockState.trades.push(trade);
    record('trade');
    return json(trade);
  }
  const answer = rest.match(/^trade\/(\d+)\/(accept|reject|withdraw)$/);
  if (answer) {
    const trade = mine.find((t) => t.id === Number(answer[1]));
    const allowed = trade && (answer[2] === 'withdraw' ? trade.from === held.entry : trade.to === held.entry);
    if (!allowed) return json({ error: 'No such trade for this team' }, 404);
    mockState.trades = mockState.trades.filter((t) => t !== trade);
    record(`trade-${answer[2]}`);
    return json({});
  }
  return json({ error: 'not_found' }, 404);
}
