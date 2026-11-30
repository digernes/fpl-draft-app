// OpenID Connect as the relay's FPL Draft accounts use it (fpl.ts), as a confidential client:
// the provider's settings from its discovery document, the authorisation address with PKCE
// (S256), state and nonce, the code and refresh-token exchanges, revoking a token, checking an
// ID token (its signature, from the provider's keys or the client secret, its issuer, audience,
// nonce and expiry), and the AES-GCM that keeps tokens encrypted at rest. Only Web Crypto.

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
}

export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri?: string;
  revocation_endpoint?: string;
}

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  token_type?: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
/** `n` random bytes, base64url: a state, a nonce, a PKCE verifier, a session token. */
export const randomString = (n = 32) => base64url(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (text: string) => base64url(await crypto.subtle.digest('SHA-256', enc.encode(text)));

/** The provider's settings, which must name the issuer asked for. */
export async function discover(issuer: string, get = fetch): Promise<Discovery> {
  const res = await get(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
  if (!res.ok) throw new Error(`The identity provider's settings answered ${res.status}`);
  const d = (await res.json()) as Discovery;
  if (d.issuer !== issuer || !d.authorization_endpoint || !d.token_endpoint)
    throw new Error('The identity provider’s settings don’t match it');
  return d;
}

/** Where to send someone to sign in, and agree to this app managing their team. */
export async function authorizeUrl(d: Discovery, c: OidcConfig, p: { state: string; nonce: string; verifier: string }) {
  const url = new URL(d.authorization_endpoint);
  const q = url.searchParams;
  q.set('response_type', 'code');
  q.set('client_id', c.clientId);
  q.set('redirect_uri', c.redirectUri);
  q.set('scope', c.scopes);
  q.set('state', p.state);
  q.set('nonce', p.nonce);
  q.set('code_challenge', await sha256(p.verifier));
  q.set('code_challenge_method', 'S256');
  return url.toString();
}

const basic = (c: OidcConfig) => `Basic ${btoa(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`)}`;

export class OidcError extends Error {
  /** The provider's error code, like invalid_grant, which means signing in again. */
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function tokenCall(d: Discovery, c: OidcConfig, form: Record<string, string>, get: typeof fetch): Promise<Tokens> {
  const res = await get(d.token_endpoint, {
    method: 'POST',
    headers: { Authorization: basic(c), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as Tokens & { error?: string; error_description?: string };
  if (!res.ok || !body.access_token)
    throw new OidcError(body.error ?? `http_${res.status}`, body.error_description ?? 'The token exchange failed');
  return body;
}

export const exchangeCode = (d: Discovery, c: OidcConfig, code: string, verifier: string, get = fetch) =>
  tokenCall(d, c, { grant_type: 'authorization_code', code, redirect_uri: c.redirectUri, code_verifier: verifier }, get);

export const refresh = (d: Discovery, c: OidcConfig, refreshToken: string, get = fetch) =>
  tokenCall(d, c, { grant_type: 'refresh_token', refresh_token: refreshToken }, get);

/** Revokes a refresh token where the provider can, so disconnecting ends it there too; quietly where it can't. */
export async function revoke(d: Discovery, c: OidcConfig, token: string, get = fetch) {
  if (!d.revocation_endpoint) return;
  await get(d.revocation_endpoint, {
    method: 'POST',
    headers: { Authorization: basic(c), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, token_type_hint: 'refresh_token' }).toString(),
  }).catch(() => undefined);
}

export interface IdClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  nonce?: string;
  name?: string;
  given_name?: string;
}

const ALGS: Record<string, { verify: AlgorithmIdentifier | EcdsaParams; key: RsaHashedImportParams | EcKeyImportParams }> = {
  RS256: { verify: { name: 'RSASSA-PKCS1-v1_5' }, key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } },
  ES256: { verify: { name: 'ECDSA', hash: 'SHA-256' }, key: { name: 'ECDSA', namedCurve: 'P-256' } },
};

/**
 * An ID token's claims, once its signature and claims check out: RS256 or ES256 by the provider's
 * keys (its JWKS), or HS256 by the client secret, the issuer, this client as its audience, the
 * nonce sent, and not expired (a minute's leeway for clocks).
 */
export async function verifyIdToken(
  idToken: string,
  d: Discovery,
  c: OidcConfig,
  nonce: string,
  now: number,
  get = fetch,
): Promise<IdClaims> {
  const [h, p, s] = idToken.split('.');
  if (!h || !p || !s) throw new OidcError('invalid_token', 'Not a signed ID token');
  const header = JSON.parse(dec.decode(fromBase64url(h))) as { alg: string; kid?: string };
  const data = enc.encode(`${h}.${p}`);
  const signature = fromBase64url(s);
  let ok = false;
  if (header.alg === 'HS256') {
    const key = await crypto.subtle.importKey('raw', enc.encode(c.clientSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify('HMAC', key, signature, data);
  } else if (ALGS[header.alg] && d.jwks_uri) {
    const { keys } = (await (await get(d.jwks_uri)).json()) as { keys: (JsonWebKey & { kid?: string })[] };
    const jwk = keys.find((k) => !header.kid || k.kid === header.kid);
    if (jwk) {
      const key = await crypto.subtle.importKey('jwk', jwk, ALGS[header.alg].key, false, ['verify']);
      ok = await crypto.subtle.verify(ALGS[header.alg].verify, key, signature, data);
    }
  }
  if (!ok) throw new OidcError('invalid_token', 'The ID token’s signature doesn’t check out');
  const claims = JSON.parse(dec.decode(fromBase64url(p))) as IdClaims;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== d.issuer) throw new OidcError('invalid_token', 'The ID token is from another issuer');
  if (!audience.includes(c.clientId)) throw new OidcError('invalid_token', 'The ID token is for another client');
  if (claims.nonce !== nonce) throw new OidcError('invalid_token', 'The ID token’s nonce doesn’t match');
  if (!(claims.exp * 1000 > now - 60_000)) throw new OidcError('invalid_token', 'The ID token has expired');
  return claims;
}

// --- Tokens at rest --------------------------------------------------------------------

/** The AES-GCM key from the FPL_TOKEN_KEY secret: 32 random bytes, base64. */
export const tokenKey = (secret: string) =>
  crypto.subtle.importKey(
    'raw',
    Uint8Array.from(atob(secret), (c) => c.charCodeAt(0)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );

/** Encrypted, bound to what it belongs to (`context`, as the additional data), with a fresh IV each time. */
export async function seal(key: CryptoKey, text: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, key, enc.encode(text));
  return `${base64url(iv)}.${base64url(box)}`;
}

export async function open(key: CryptoKey, sealed: string, context: string): Promise<string> {
  const [iv, box] = sealed.split('.');
  const text = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64url(iv), additionalData: enc.encode(context) },
    key,
    fromBase64url(box),
  );
  return dec.decode(text);
}
