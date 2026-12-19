import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Writable } from 'node:stream';
import type { Sql } from 'postgres';
import type { Hono } from 'hono';
import { setupTestDb, withUser } from '../test/pg.js';
import { makeTestApp } from '../test/fakes.js';
import { createLogger } from './logger.js';
import { createScribeAuth } from './scribe-auth.js';
import type { Email } from './mail.js';

const API = 'https://api.libertino.chat';
const SITE = 'https://libertino.chat';
const EMAIL = 'dr.test@example.com';
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new password';
const OK = 200;
const REDIRECT = 302;
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const UNAVAILABLE = 503;
// Long enough for a background email send to have run, had one been started.
const SETTLE_MS = 50;

let sql: Sql;
let teardown: () => Promise<void>;
let scribe: ReturnType<typeof createScribeAuth>;
let app: Hono;
const sent: Email[] = [];
const logLines: string[] = [];

beforeAll(async () => {
  const db = await setupTestDb();
  sql = db.sql;
  teardown = db.teardown;
  // Better Auth runs as the gateway's own limited role, as in production.
  await sql.unsafe(`alter role libertino_gateway login password 'gateway-test'`);
  const logger = createLogger(new Writable({ write: (chunk, _enc, done) => { logLines.push(String(chunk)); done(); } }));
  scribe = createScribeAuth({
    databaseUrl: withUser(db.url, 'libertino_gateway', 'gateway-test'),
    secret: 'test-secret-that-is-long-enough-for-better-auth',
    apiUrl: API,
    siteUrl: SITE,
    mailer: { send: async (email) => { sent.push(email); } },
    logger,
    rateLimit: false,
  });
  app = makeTestApp({ scribeAuth: scribe.auth, logger });
});

afterAll(async () => {
  await scribe.close();
  await teardown();
});

const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
  app.request(`${API}/api/auth${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      Origin: SITE,
      'X-Real-IP': '203.0.113.9',
      'User-Agent': 'test-browser',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.cookie ? { Cookie: init.cookie } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

// The cookie header a browser would send back, from a response's Set-Cookie lines.
const cookieFrom = (res: Response) =>
  res.headers.getSetCookie().map((line) => line.split(';')[0]).filter((pair) => !pair.endsWith('=')).join('; ');

const lastEmailTo = async (to: string, subject: string) => {
  const matches = (email: Email) => email.to === to && email.subject.includes(subject);
  await vi.waitFor(() => expect(sent.some(matches)).toBe(true));
  const email = sent.filter(matches).at(-1);
  if (!email) throw new Error('no email');
  return email;
};

const linkIn = (email: Email) => {
  const url = email.text.split('\n').find((line) => line.startsWith(API));
  if (!url) throw new Error('no link in email');
  return new URL(url);
};

let sessionCookie = '';

it('sign-up saves the account and sends a confirm email, without signing in', async () => {
  const res = await call('/sign-up/email', {
    body: { email: EMAIL, password: PASSWORD, name: 'Dana Test', callbackURL: `${SITE}/scribe/welcome` },
  });
  expect(res.status).toBe(OK);
  expect(cookieFrom(res)).not.toContain('session_token');
  const email = await lastEmailTo(EMAIL, 'Confirm your email');
  expect(email.html).toContain('Confirm my email');
  const rows = await sql`select name, "emailVerified" from scribe."user" where email = ${EMAIL}`;
  expect(rows).toEqual([{ name: 'Dana Test', emailVerified: false }]);
});

it('a short password is turned away', async () => {
  const res = await call('/sign-up/email', { body: { email: 'short@example.com', password: 'short', name: 'Short' } });
  expect(res.status).toBe(BAD_REQUEST);
});

it('sign-in before the email is confirmed is refused', async () => {
  // The site's sign-in page sends the welcome page along, so the new confirm email it triggers leads there too.
  const res = await call('/sign-in/email', { body: { email: EMAIL, password: PASSWORD, callbackURL: `${SITE}/scribe/welcome` } });
  expect(res.status).toBe(FORBIDDEN);
});

it('the confirm link signs the person in and sends them to the welcome page', async () => {
  const link = linkIn(await lastEmailTo(EMAIL, 'Confirm your email'));
  const res = await call(`${link.pathname.replace('/api/auth', '')}${link.search}`);
  expect(res.status).toBe(REDIRECT);
  expect(res.headers.get('location')).toBe(`${SITE}/scribe/welcome`);
  sessionCookie = cookieFrom(res);
  expect(sessionCookie).toContain('__Secure-better-auth.session_token=');
  const session = await (await call('/get-session', { cookie: sessionCookie })).json();
  expect(session.user).toMatchObject({ email: EMAIL, emailVerified: true, name: 'Dana Test' });
});

it('sessions keep no IP address or user agent', async () => {
  const rows = await sql`select "ipAddress", "userAgent" from scribe."session"`;
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((row) => row.ipAddress === null && row.userAgent === null)).toBe(true);
});

it('onboarding saves a specialty and note style from the lists', async () => {
  const res = await call('/update-user', { cookie: sessionCookie, body: { specialty: 'Pediatrics', noteStyle: 'soap' } });
  expect(res.status).toBe(OK);
  const session = await (await call('/get-session', { cookie: sessionCookie })).json();
  expect(session.user).toMatchObject({ specialty: 'Pediatrics', noteStyle: 'soap' });
});

it('a specialty or note style outside the lists is refused', async () => {
  expect((await call('/update-user', { cookie: sessionCookie, body: { specialty: 'Wizardry' } })).status).toBe(BAD_REQUEST);
  expect((await call('/update-user', { cookie: sessionCookie, body: { noteStyle: 'poem' } })).status).toBe(BAD_REQUEST);
});

it('a callback to another site is refused', async () => {
  const res = await call('/sign-in/email', { body: { email: EMAIL, password: PASSWORD, callbackURL: 'https://evil.example/x' } });
  expect(res.status).toBe(FORBIDDEN);
});

it('a password reset email leads to a new password that works', async () => {
  const ask = await call('/request-password-reset', { body: { email: EMAIL, redirectTo: `${SITE}/scribe/reset` } });
  expect(ask.status).toBe(OK);
  const link = linkIn(await lastEmailTo(EMAIL, 'Reset your Libertino password'));
  const open = await call(`${link.pathname.replace('/api/auth', '')}${link.search}`);
  expect(open.status).toBe(REDIRECT);
  const landing = new URL(open.headers.get('location') ?? '');
  expect(`${landing.origin}${landing.pathname}`).toBe(`${SITE}/scribe/reset`);
  const token = landing.searchParams.get('token');
  expect(token).toBeTruthy();

  expect((await call('/reset-password', { body: { newPassword: NEW_PASSWORD, token } })).status).toBe(OK);
  expect((await call('/sign-in/email', { body: { email: EMAIL, password: PASSWORD } })).status).toBe(UNAUTHORIZED);
  const signIn = await call('/sign-in/email', { body: { email: EMAIL, password: NEW_PASSWORD } });
  expect(signIn.status).toBe(OK);
  // The reset signed out every older session.
  const old = await (await call('/get-session', { cookie: sessionCookie })).json();
  expect(old).toBeNull();
});

it('a reset request for an unknown address looks the same and sends nothing', async () => {
  const before = sent.length;
  const res = await call('/request-password-reset', { body: { email: 'nobody@example.com', redirectTo: `${SITE}/scribe/reset` } });
  expect(res.status).toBe(OK);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  expect(sent.length).toBe(before);
});

it('the log never holds an email address, a reset token or an IP address', () => {
  const log = logLines.join('');
  expect(log).toContain('/api/auth/reset-password/:token');
  expect(log).not.toContain('example.com');
  expect(log).not.toContain('203.0.113.9');
  expect(log.split('/reset-password/').slice(1).every((rest) => rest.startsWith(':token'))).toBe(true);
});

it('the site may call with credentials', async () => {
  const res = await app.request(`${API}/api/auth/get-session`, { method: 'OPTIONS', headers: { Origin: SITE, 'Access-Control-Request-Method': 'GET' } });
  expect(res.headers.get('access-control-allow-origin')).toBe(SITE);
  expect(res.headers.get('access-control-allow-credentials')).toBe('true');
});

it('without a secret the scribe routes answer 503', async () => {
  const off = makeTestApp();
  expect((await off.request(`${API}/api/auth/get-session`)).status).toBe(UNAVAILABLE);
});
