import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { actionProblem, actionSummary, FplAction } from '../src/shared/fpl-actions.ts';
import {
  authorizeUrl,
  base64url,
  open,
  seal,
  sha256,
  tokenKey,
  verifyIdToken,
  type Discovery,
  type OidcConfig,
} from '../worker/fpl-oidc.ts';

const d: Discovery = {
  issuer: 'https://idp.example/as',
  authorization_endpoint: 'https://idp.example/as/authorize',
  token_endpoint: 'https://idp.example/as/token',
  jwks_uri: 'https://idp.example/as/jwks',
};
const c: OidcConfig = {
  issuer: d.issuer,
  clientId: 'draft-app',
  clientSecret: 's3cret',
  redirectUri: 'https://relay.example/fpl/callback',
  scopes: 'openid',
};
const NOW = Date.parse('2026-09-01T12:00:00Z');
const claims = (more: object = {}) => ({ iss: d.issuer, sub: 'u1', aud: 'draft-app', exp: NOW / 1000 + 300, nonce: 'n1', ...more });

// An ID token signed RS256 by a provider whose keys `get` serves.
async function rsaProvider() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const enc = new TextEncoder();
  const sign = async (payload: object, kid = 'k1') => {
    const head = base64url(enc.encode(JSON.stringify({ alg: 'RS256', kid })));
    const body = base64url(enc.encode(JSON.stringify(payload)));
    return `${head}.${body}.${base64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, enc.encode(`${head}.${body}`)))}`;
  };
  const get = (async () => Response.json({ keys: [jwk] })) as unknown as typeof fetch;
  return { sign, get };
}

describe('OpenID Connect', () => {
  it('asks for a code with PKCE’s S256 challenge of the verifier', async () => {
    const url = new URL(await authorizeUrl(d, c, { state: 's', nonce: 'n', verifier: 'v'.repeat(43) }));
    assert.equal(url.searchParams.get('code_challenge'), await sha256('v'.repeat(43)));
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  });

  it('takes an ID token signed with the provider’s published key, for this client, with the nonce sent', async () => {
    const { sign, get } = await rsaProvider();
    assert.equal((await verifyIdToken(await sign(claims()), d, c, 'n1', NOW, get)).sub, 'u1');
  });

  it('turns away a token from elsewhere, for another client, with another nonce, run out or tampered with', async () => {
    const { sign, get } = await rsaProvider();
    const no = async (token: string, why: RegExp) => assert.rejects(verifyIdToken(token, d, c, 'n1', NOW, get), why);
    await no(await sign(claims({ iss: 'https://evil.example' })), /another issuer/);
    await no(await sign(claims({ aud: 'someone-else' })), /another client/);
    await no(await sign(claims({ nonce: 'n2' })), /nonce/);
    await no(await sign(claims({ exp: NOW / 1000 - 120 })), /expired/);
    const [h, , s] = (await sign(claims())).split('.');
    await no(`${h}.${base64url(new TextEncoder().encode(JSON.stringify(claims({ sub: 'u2' }))))}.${s}`, /signature/);
    await no('not.a-token', /signed/);
  });
});

describe('tokens at rest', () => {
  it('are sealed with a fresh IV each time, and open only with their own context', async () => {
    const key = await tokenKey(btoa('k'.repeat(32)));
    const a = await seal(key, 'secret-token', 'access:u1');
    assert.notEqual(a, await seal(key, 'secret-token', 'access:u1'));
    assert.ok(!a.includes('secret-token'));
    assert.equal(await open(key, a, 'access:u1'), 'secret-token');
    await assert.rejects(open(key, a, 'access:u2'));
  });
});

describe('a move', () => {
  const name = (pid: number) => ({ 11: 'Raya', 12: 'Saka', 13: 'Palmer', 61: 'Gordon' })[pid] ?? `#${pid}`;
  const team = (id: number) => ({ 2: 'Bob FC' })[id] ?? `#${id}`;

  it('is one of the five kinds, its players as FPL’s ids', () => {
    assert.ok(FplAction.safeParse({ kind: 'free-agent', in: 61, out: 12 }).success);
    assert.ok(!FplAction.safeParse({ kind: 'free-agent', in: 61 }).success);
    assert.ok(!FplAction.safeParse({ kind: 'lineup', picks: [1, 2] }).success);
    assert.ok(!FplAction.safeParse({ kind: 'trade-respond', trade: 1, answer: 'maybe' }).success);
  });

  it('holds together: no player for himself or twice, a trade as many each way', () => {
    assert.equal(actionProblem({ kind: 'free-agent', in: 12, out: 12 }), 'A player can’t replace himself');
    assert.equal(
      actionProblem({
        kind: 'waivers',
        claims: [
          { in: 61, out: 12 },
          { in: 61, out: 11 },
        ],
      }),
      'Each player can be claimed once',
    );
    assert.match(actionProblem({ kind: 'trade-propose', to: 2, give: [12, 11], get: [13] })!, /as many players each way/);
    assert.equal(
      actionProblem({ kind: 'lineup', picks: [...Array(14).keys()].map((i) => i + 1).concat(1) }),
      'Each player once in the lineup',
    );
    assert.equal(actionProblem({ kind: 'waivers', claims: [{ in: 61, out: 12 }] }), null);
  });

  it('says itself in words, to be confirmed by', () => {
    assert.equal(actionSummary({ kind: 'free-agent', in: 61, out: 12 }, name, team), 'Sign Gordon, dropping Saka');
    assert.equal(
      actionSummary(
        {
          kind: 'waivers',
          claims: [
            { in: 61, out: 12 },
            { in: 13, out: 11 },
          ],
        },
        name,
        team,
      ),
      'Waiver claims: 1. Gordon for Saka; 2. Palmer for Raya',
    );
    assert.equal(actionSummary({ kind: 'waivers', claims: [] }, name, team), 'No waiver claims');
    assert.equal(actionSummary({ kind: 'trade-propose', to: 2, give: [12], get: [13] }, name, team), 'Offer Bob FC Saka for Palmer');
    assert.equal(actionSummary({ kind: 'trade-respond', trade: 7, answer: 'accept' }, name, team), 'Accept trade 7');
  });
});
