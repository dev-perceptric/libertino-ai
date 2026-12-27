import { it, expect } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { createAuthenticator, createConnectAuthenticator } from './auth.js';
import { makeTestApp } from '../test/fakes.js';

// Clerk signs session tokens with RS256 and publishes the public keys at <issuer>/.well-known/jwks.json.
const ISSUER = 'https://clerk.test';
const SITE = 'https://libertino.chat';
const USER = 'user_2abc';
const UNAUTHORIZED = 401;
const NO_CONTENT = 204;

const clerkKeys = await generateKeyPair('RS256');
const otherKeys = await generateKeyPair('RS256');
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(clerkKeys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] });

type SignOptions = { exp?: string; key?: CryptoKey; iss?: string; sub?: string };
const sign = (claims: object = {}, { exp = '1h', key = clerkKeys.privateKey, iss = ISSUER, sub = USER }: SignOptions = {}) =>
  new SignJWT({ azp: SITE, sid: 'sess_1', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(iss).setSubject(sub).setIssuedAt().setExpirationTime(exp)
    .sign(key);

const auth = () => createAuthenticator({ keys, issuer: ISSUER, authorizedParties: [SITE] });

it('accepts a Clerk session token and returns the Clerk user id', async () => {
  expect(await auth().verify(await sign())).toEqual({ userId: USER });
});

it('rejects expired tokens, tokens signed by another key and tokens from another issuer', async () => {
  const a = auth();
  expect(await a.verify(await sign({}, { exp: '-1m' }))).toBeNull();
  expect(await a.verify(await sign({}, { key: otherKeys.privateKey }))).toBeNull();
  expect(await a.verify(await sign({}, { iss: 'https://other.clerk.test' }))).toBeNull();
});

it('rejects a token issued for another site', async () => {
  expect(await auth().verify(await sign({ azp: 'https://evil.test' }))).toBeNull();
});

it('rejects a token with no user', async () => {
  expect(await auth().verify(await sign({}, { sub: '' }))).toBeNull();
});

it('rejects garbage, unsigned and HS256 tokens', async () => {
  const a = auth();
  expect(await a.verify('not-a-jwt')).toBeNull();
  const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"sub":"${USER}","iss":"${ISSUER}","azp":"${SITE}"}`).toString('base64url')}.`;
  expect(await a.verify(unsigned)).toBeNull();
  const hs = await new SignJWT({ azp: SITE }).setProtectedHeader({ alg: 'HS256' }).setIssuer(ISSUER).setSubject(USER)
    .setExpirationTime('1h').sign(new TextEncoder().encode('a-shared-secret-at-least-32-characters!!'));
  expect(await a.verify(hs)).toBeNull();
});

it('route without bearer gets 401 unauthorized', async () => {
  const res = await makeTestApp({ auth: auth() }).request('/v1/chat', { method: 'POST' });
  expect(res.status).toBe(UNAUTHORIZED);
  expect(await res.json()).toEqual({ error: 'unauthorized' });
});

it.each([
  ['https://app.libertino.chat', true],
  [SITE, true],
  ['https://evil.test', false],
])('CORS preflight on /v1/chat is not blocked by auth, and only our addresses pass: %s', async (origin, passes) => {
  const res = await makeTestApp({ auth: auth() }).request('/v1/chat', {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST' },
  });
  expect(res.status).toBe(NO_CONTENT);
  expect(res.headers.get('access-control-allow-origin')).toBe(passes ? origin : null);
});

const CONNECTED = { azp: undefined, sid: undefined, client_id: 'client_chatgpt', scope: 'openid' };

it('keeps connected apps out of the chat, and chat tokens out of the connection', async () => {
  const connect = createConnectAuthenticator({ keys, issuer: ISSUER }, async () => { throw new Error('no call expected'); });
  const appToken = await sign(CONNECTED);
  expect(await auth().verify(appToken)).toBeNull();
  expect(await connect.verify(appToken)).toEqual({ userId: USER });
  expect(await connect.verify(await sign())).toBeNull();
  expect(await connect.verify(await sign(CONNECTED, { exp: '-1m' }))).toBeNull();
  expect(await connect.verify(await sign(CONNECTED, { key: otherKeys.privateKey }))).toBeNull();
});

it('asks Clerk about tokens only Clerk can read, and remembers the answer for a minute', async () => {
  let [asked, clock] = [0, 0];
  const connect = createConnectAuthenticator({ keys, issuer: ISSUER }, (async (_url: string, init: RequestInit) => {
    asked += 1;
    return new Headers(init.headers).get('authorization') === 'Bearer oat_good' ? Response.json({ sub: USER }) : new Response('', { status: UNAUTHORIZED });
  }) as typeof fetch, () => clock);
  expect(await connect.verify('oat_good')).toEqual({ userId: USER });
  expect(await connect.verify('oat_good')).toEqual({ userId: USER });
  expect(asked).toBe(1);
  clock = 61_000;
  await connect.verify('oat_good');
  expect(asked).toBe(2);
  expect(await connect.verify('oat_bad')).toBeNull();
});
