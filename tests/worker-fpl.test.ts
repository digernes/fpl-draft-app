import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import type { FplAccount, FplPending, FplResult } from '../src/shared/fpl-actions.ts';
import { FplAccounts, fplStatus, type FplEnv } from '../worker/fpl.ts';
import { MOCK_ACCESS_SECONDS, mockRoute, mockState } from '../worker/fpl-mock.ts';
import worker from '../worker/index.ts';
import { sqlStorage } from './fixtures/sql-storage.ts';

// The relay with its stand-ins for the Premier League's sign-in and FPL Draft, as worker/.dev.vars
// sets them up, and a site whose league is Ann (1), Bob (2) and Cy (3).
const RELAY = 'http://localhost:8787';
const SITE = 'https://site.example';
const APP = 'https://draft.example/';
const env: FplEnv & { FPL_MOCK: string } = {
  FPL_MOCK: '1',
  FPL_ISSUER: `${RELAY}/fpl-mock/as`,
  FPL_CLIENT_ID: 'draft-app-local',
  FPL_CLIENT_SECRET: 'local-test-secret',
  FPL_TOKEN_KEY: btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i))),
  FPL_REDIRECT_URI: `${RELAY}/fpl/callback`,
  FPL_API: `${RELAY}/fpl-mock/api`,
  FPL_APP_URL: APP,
  SITE_URL: SITE,
};
const site = {
  meta: { season: '2026/27' },
  matches: [],
  gameweeks: [],
  managers: [
    { id: 1, first: 'Ann', team: 'Ann’s & Co' },
    { id: 2, first: 'Bob', team: 'Bob FC' },
    { id: 3, first: 'Cy', team: 'Cy United' },
  ],
  players: { 11: { name: 'Raya' }, 12: { name: 'Saka' }, 13: { name: 'Palmer' }, 14: { name: 'Salah' }, 61: { name: 'Gordon' } },
};

let accounts: FplAccounts;
let sql: SqlStorage;
let clock = Date.parse('2026-09-01T12:00:00Z');
// How the relay asked its Durable Object to treat redirects, call by call.
let redirects: (RequestRedirect | undefined)[] = [];

beforeEach(() => {
  clock = Date.parse('2026-09-01T12:00:00Z');
  redirects = [];
  sql = sqlStorage();
  accounts = new FplAccounts({ storage: { sql } } as never, env);
  accounts.now = () => clock;
  env.FPL = {
    idFromName: (name: string) => ({ toString: () => name }),
    get: () => ({
      fetch: (input: string | Request, init?: RequestInit) => {
        redirects.push(init?.redirect);
        return accounts.fetch(new Request(input, init));
      },
    }),
  };
  Object.assign(mockState, { codes: new Map(), access: new Map(), refresh: new Map(), claims: new Map(), trades: [], moves: [] });
  // The stand-ins answer for the relay's own address, the site for its data.json, and nothing else.
  mock.method(globalThis, 'fetch', async (input: string | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.startsWith(`${RELAY}/fpl-mock/`)) return (await mockRoute(request, env, clock))!;
    if (request.url.startsWith(SITE)) return Response.json(site);
    return new Response('Forbidden', { status: 403 });
  });
});
afterEach(() => mock.restoreAll());

async function call(path: string, body?: object, token?: string) {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await worker.fetch(
    new Request(`${RELAY}${path}`, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers }),
    env as never,
    { waitUntil() {} },
  );
  return {
    status: res.status,
    location: res.headers.get('Location'),
    body: (await res.json().catch(() => null)) as Record<string, unknown>,
  };
}

// Signing in at the stand-in provider as a manager: its sign-in page's link for them, followed.
async function signIn(entry = 1, name = 'Ann') {
  const { body } = await call('/fpl/connect', {});
  const authorize = new URL(String(body.url));
  const approve = new URL(`${env.FPL_ISSUER}/approve`);
  for (const key of ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge'])
    approve.searchParams.set(key, authorize.searchParams.get(key)!);
  approve.searchParams.set('entry', String(entry));
  approve.searchParams.set('name', name);
  const back = new URL((await fetch(approve)).headers.get('Location')!);
  return { authorize, callback: await call(`/fpl/callback${back.search}`) };
}

// Signed in and the page's session taken, as the Account page does on its way back.
async function connected(entry = 1, name = 'Ann') {
  const { callback } = await signIn(entry, name);
  const code = callback.location!.match(/#\/account\/fpl\/(.+)$/)![1];
  return (await call('/fpl/session', { code })).body as { token: string; account: FplAccount };
}

describe('whether connecting is possible', () => {
  it('is only once everything’s set, and the stand-ins only ever with their own provider', () => {
    assert.deepEqual(fplStatus(env), { available: true, mock: true });
    assert.deepEqual(fplStatus({ ...env, FPL_CLIENT_SECRET: undefined }), { available: false, mock: true });
    assert.deepEqual(fplStatus({ ...env, FPL_MOCK: undefined }), { available: false, mock: false }); // the stand-in issuer without the stand-ins
    assert.deepEqual(fplStatus({ ...env, FPL_ISSUER: 'https://account.premierleague.com/as' }), { available: false, mock: true });
    // The live relay today: nothing set but where to send managers back.
    assert.deepEqual(fplStatus({ FPL_APP_URL: APP }), { available: false, mock: false });
  });

  it('turns everything but the status away until then', async () => {
    const off = { FPL_APP_URL: APP };
    const res = await worker.fetch(new Request(`${RELAY}/fpl/connect`, { method: 'POST', body: '{}' }), off as never, { waitUntil() {} });
    assert.equal(res.status, 503);
    const status = await worker.fetch(new Request(`${RELAY}/fpl/status`), off as never, { waitUntil() {} });
    assert.deepEqual(await status.json(), { available: false, mock: false });
    // And the stand-ins aren't there at all.
    assert.equal(
      (await worker.fetch(new Request(`${RELAY}/fpl-mock/as/.well-known/openid-configuration`), off as never, { waitUntil() {} })).status,
      404,
    );
  });
});

describe('connecting an account', () => {
  it('sends the manager to the provider to sign in, with PKCE, a state and a nonce', async () => {
    const { authorize } = await signIn();
    const q = authorize.searchParams;
    assert.equal(`${authorize.origin}${authorize.pathname}`, `${env.FPL_ISSUER}/authorize`);
    assert.deepEqual(
      ['response_type', 'client_id', 'redirect_uri', 'scope', 'code_challenge_method'].map((k) => q.get(k)),
      ['code', 'draft-app-local', `${RELAY}/fpl/callback`, 'openid profile offline_access', 'S256'],
    );
    assert.match(q.get('state')!, /^[A-Za-z0-9_-]{43}$/);
    assert.match(q.get('nonce')!, /^[A-Za-z0-9_-]{43}$/);
    assert.match(q.get('code_challenge')!, /^[A-Za-z0-9_-]{43}$/);
  });

  it('comes back to the Account page with a one-time code that gives the device its session, and keeps FPL’s tokens encrypted', async () => {
    const { callback } = await signIn();
    assert.equal(callback.status, 302);
    // The redirect is the browser's to follow, not the relay's own call to its Durable Object.
    assert.ok(redirects.length && redirects.every((r) => r === 'manual'));
    assert.match(callback.location!, /^https:\/\/draft\.example\/#\/account\/fpl\/[A-Za-z0-9_-]{43}$/);
    const code = callback.location!.split('/').at(-1)!;
    const { status, body } = await call('/fpl/session', { code });
    assert.equal(status, 200);
    assert.match(String(body.token), /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(
      { ...(body.account as FplAccount), connectedAt: 0 },
      { entry: 1, name: 'Ann', connectedAt: 0, status: 'connected', mock: true },
    );
    // The code is good once.
    assert.equal((await call('/fpl/session', { code })).status, 400);
    // FPL's tokens are kept sealed, and the session token only as its hash.
    const [row] = sql.exec<Record<string, string>>('SELECT * FROM connections').toArray();
    const held = [...mockState.access.keys(), ...mockState.refresh.keys()];
    assert.ok(held.length === 2 && held.every((t) => !JSON.stringify(row).includes(t)));
    assert.ok(!JSON.stringify(sql.exec('SELECT * FROM sessions').toArray()).includes(String(body.token)));
  });

  it('says why it didn’t work: cancelled, a state used or run out, or a team not in this league', async () => {
    const { body } = await call('/fpl/connect', {});
    const state = new URL(String(body.url)).searchParams.get('state')!;
    assert.match((await call(`/fpl/callback?error=access_denied&state=${state}`)).location!, /#\/account\/fpl-error\/cancelled$/);
    assert.match((await call(`/fpl/callback?code=x&state=${state}`)).location!, /#\/account\/fpl-error\/expired$/); // used up by the first
    assert.match((await call('/fpl/callback?code=x&state=made-up')).location!, /#\/account\/fpl-error\/expired$/);
    const { callback } = await signIn(9, 'Zed');
    assert.match(callback.location!, /#\/account\/fpl-error\/not-in-league$/);
    // A code that's been waiting too long.
    const late = await signIn();
    clock += 3 * 60 * 1000;
    assert.equal((await call('/fpl/session', { code: late.callback.location!.split('/').at(-1) })).status, 400);
  });

  it('turns away a code the provider didn’t give, and an ID token that doesn’t check out', async () => {
    const { body } = await call('/fpl/connect', {});
    const state = new URL(String(body.url)).searchParams.get('state')!;
    assert.match((await call(`/fpl/callback?code=forged&state=${state}`)).location!, /#\/account\/fpl-error\/refused$/);
  });

  it('knows the account on every device it’s connected on, and no one else', async () => {
    const { token } = await connected();
    assert.equal(((await call('/fpl/me', undefined, token)).body.account as FplAccount).entry, 1);
    assert.equal((await call('/fpl/me', undefined, 'A'.repeat(43))).status, 401);
    assert.equal((await call('/fpl/me')).status, 401);
  });
});

describe('making moves', () => {
  it('makes a move and says what it did, with the players’ names, and what’s still to go through', async () => {
    const { token } = await connected();
    const r = (await call('/fpl/action', { kind: 'waivers', claims: [{ in: 61, out: 12 }] }, token)).body as unknown as FplResult;
    assert.deepEqual(r, {
      ok: true,
      message: 'Waiver claims: 1. Gordon for Saka',
      pending: { claims: [{ in: 61, out: 12 }], trades: [] },
    });
    assert.deepEqual(((await call('/fpl/pending', undefined, token)).body as unknown as FplPending).claims, [{ in: 61, out: 12 }]);
    const free = (await call('/fpl/action', { kind: 'free-agent', in: 61, out: 11 }, token)).body as unknown as FplResult;
    assert.equal(free.message, 'Sign Gordon, dropping Raya');
    assert.deepEqual(
      mockState.moves.map((m) => [m.entry, m.kind]),
      [
        [1, 'waivers'],
        [1, 'free-agency'],
      ],
    );
  });

  it('offers a trade and lets it be withdrawn by the one who made it, or answered by the other', async () => {
    const ann = await connected(1, 'Ann');
    const offer = (await call('/fpl/action', { kind: 'trade-propose', to: 2, give: [12], get: [13] }, ann.token))
      .body as unknown as FplResult;
    assert.equal(offer.message, 'Offer Bob FC Saka for Palmer');
    const [trade] = offer.pending!.trades;
    const bob = await connected(2, 'Bob');
    assert.equal((await call('/fpl/action', { kind: 'trade-respond', trade: trade.id, answer: 'withdraw' }, bob.token)).status, 422);
    assert.equal((await call('/fpl/action', { kind: 'trade-respond', trade: trade.id, answer: 'accept' }, bob.token)).status, 200);
    assert.deepEqual(((await call('/fpl/pending', undefined, ann.token)).body as unknown as FplPending).trades, []);
  });

  it('turns away a move that isn’t one, or doesn’t hold together', async () => {
    const { token } = await connected();
    const no = async (move: object) => (await call('/fpl/action', move, token)).status;
    assert.equal(await no({ kind: 'sell-everyone' }), 400);
    assert.equal(await no({ kind: 'free-agent', in: 12, out: 12 }), 400);
    assert.equal(await no({ kind: 'trade-propose', to: 1, give: [12], get: [13] }), 400); // with itself
    assert.equal(await no({ kind: 'trade-propose', to: 2, give: [12, 11], get: [13] }), 400);
    assert.equal(await no({ kind: 'lineup', picks: [1, 2, 3] }), 400);
    assert.equal(mockState.moves.length, 0);
  });
});

describe('the sign-in over time', () => {
  it('refreshes FPL’s token once it runs out, keeping the new refresh token in place of the old', async () => {
    const { token } = await connected();
    const [firstRefresh] = mockState.refresh.keys();
    clock += (MOCK_ACCESS_SECONDS + 1) * 1000;
    assert.equal((await call('/fpl/pending', undefined, token)).status, 200);
    assert.ok(!mockState.refresh.has(firstRefresh));
    assert.equal(mockState.refresh.size, 1);
    // And keeps working on the refreshed one.
    clock += (MOCK_ACCESS_SECONDS + 1) * 1000;
    assert.equal((await call('/fpl/pending', undefined, token)).status, 200);
  });

  it('asks to connect again once FPL no longer takes the sign-in, forgetting its tokens', async () => {
    const { token } = await connected();
    mockState.refresh.clear(); // revoked at the provider, say
    clock += (MOCK_ACCESS_SECONDS + 1) * 1000;
    const res = await call('/fpl/action', { kind: 'free-agent', in: 61, out: 11 }, token);
    assert.equal(res.status, 409);
    assert.match(String(res.body.error), /sign in again/);
    assert.equal(((await call('/fpl/me', undefined, token)).body.account as FplAccount).status, 'reconnect');
    const [row] = sql.exec<Record<string, string | null>>('SELECT access, refresh FROM connections').toArray();
    assert.deepEqual({ ...row }, { access: null, refresh: null });
    // Connecting again mends it, on the same device.
    await connected();
    assert.equal(((await call('/fpl/me', undefined, token)).body.account as FplAccount).status, 'connected');
  });

  it('disconnects: the token revoked with the provider, the account and its sessions forgotten', async () => {
    const { token } = await connected();
    assert.equal(mockState.refresh.size, 1);
    assert.equal((await call('/fpl/disconnect', {}, token)).status, 200);
    assert.equal(mockState.refresh.size, 0);
    assert.equal((await call('/fpl/me', undefined, token)).status, 401);
    assert.equal(sql.exec('SELECT * FROM connections').toArray().length, 0);
  });
});
