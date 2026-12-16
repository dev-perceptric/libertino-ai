import { it, expect } from 'vitest';
import { SignJWT } from 'jose';
import { createAuthenticator } from './auth.js';
import { makeTestApp } from '../test/fakes.js';

const secret = 'test-secret-at-least-32-characters-long!!';
const sign = (claims: object, exp = '1h', key = secret) =>
  new SignJWT({ role: 'authenticated', ...claims }).setProtectedHeader({ alg: 'HS256' })
    .setAudience('authenticated').setSubject('11111111-1111-1111-1111-111111111111')
    .setExpirationTime(exp).sign(new TextEncoder().encode(key));

it('accepts a valid token', async () => {
  expect(await createAuthenticator(secret).verify(await sign({}))).toEqual({ userId: '11111111-1111-1111-1111-111111111111' });
});
it('rejects expired, wrong-secret and anon tokens', async () => {
  const a = createAuthenticator(secret);
  expect(await a.verify(await sign({}, '-1m'))).toBeNull();
  expect(await a.verify(await sign({}, '1h', 'another-secret-at-least-32-characters!!'))).toBeNull();
  expect(await a.verify(await sign({ role: 'anon' }))).toBeNull();
});
it('rejects garbage and unsigned tokens', async () => {
  const a = createAuthenticator(secret);
  expect(await a.verify('not-a-jwt')).toBeNull();
  const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"x","role":"authenticated","aud":"authenticated"}').toString('base64url')}.`;
  expect(await a.verify(unsigned)).toBeNull();
});
it('route without bearer gets 401 unauthorized', async () => {
  const res = await makeTestApp({ auth: createAuthenticator(secret) }).request('/v1/chat', { method: 'POST' });
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: 'unauthorized' });
});
it('CORS preflight on /v1/chat is not blocked by auth', async () => {
  const res = await makeTestApp({ auth: createAuthenticator(secret) }).request('/v1/chat', {
    method: 'OPTIONS',
    headers: { origin: 'https://libertino.chat', 'access-control-request-method': 'POST' },
  });
  expect(res.status).toBe(204);
  expect(res.headers.get('access-control-allow-origin')).toBe('https://libertino.chat');
});
