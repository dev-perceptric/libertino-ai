import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Writable } from 'node:stream';
import type { Sql } from 'postgres';
import { MAX_SEGMENT_BYTES, SCRIBE_FREE_NOTES_PER_MONTH } from '@libertino/contracts';
import { setupTestDb, withUser } from '../test/pg.js';
import { fakeRouter, makeTestApp } from '../test/fakes.js';
import { createLogger } from './logger.js';
import { createScribeAuth } from './scribe-auth.js';
import { createStores } from './db.js';
import { noteSystemPrompt, noteUserPrompt } from './scribe-prompts.js';
import type { Email } from './mail.js';

const API = 'https://api.libertino.chat';
const SITE = 'https://libertino.chat';
const OK = 200;
const UNAUTHORIZED = 401;
const TOO_LARGE = 413;
const UNSUPPORTED = 415;
const INVALID = 422;
const TOO_MANY = 429;
const BAD_GATEWAY = 502;
const TRANSCRIPT = 'Doctor: What brings you in? Patient: A sore throat for three days, no fever.';
const NOTE_PARTS = ['## Subjective\n', 'Sore throat x3 days, no fever.\n', '## Objective\nNot discussed.\n'];
const SECRET_WORDS = 'sore throat';
// A few bytes standing in for a recorded part.
const SOME_AUDIO = new Uint8Array([1, 2, 3]);

let sql: Sql;
let teardown: () => Promise<void>;
let scribe: ReturnType<typeof createScribeAuth>;
let stores: ReturnType<typeof createStores>;
let cookie = '';
const sent: Email[] = [];
const logLines: string[] = [];
const logger = createLogger(new Writable({ write: (chunk, _enc, done) => { logLines.push(String(chunk)); done(); } }));

const authCall = (path: string, body?: unknown) =>
  makeTestApp({ scribeAuth: scribe.auth }).request(`${API}/api/auth${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Origin: SITE, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

beforeAll(async () => {
  const db = await setupTestDb();
  sql = db.sql;
  teardown = db.teardown;
  await sql.unsafe(`alter role libertino_gateway login password 'gateway-test'`);
  const gatewayUrl = withUser(db.url, 'libertino_gateway', 'gateway-test');
  stores = createStores(gatewayUrl);
  scribe = createScribeAuth({
    databaseUrl: gatewayUrl,
    secret: 'test-secret-that-is-long-enough-for-better-auth',
    apiUrl: API,
    siteUrl: SITE,
    mailer: { send: async (email) => { sent.push(email); } },
    logger,
    rateLimit: false,
  });
  // A confirmed account, signed in through its confirm link.
  await authCall('/sign-up/email', { email: 'visit@example.com', password: 'a long enough password', name: 'Sam Test' });
  await vi.waitFor(() => expect(sent.length).toBe(1));
  const link = new URL(sent[0].text.split('\n').find((line) => line.startsWith(API)) ?? '');
  const res = await authCall(`${link.pathname.replace('/api/auth', '')}${link.search}`);
  cookie = res.headers.getSetCookie().map((line) => line.split(';')[0]).filter((pair) => !pair.endsWith('=')).join('; ');
});

afterAll(async () => {
  await stores.close();
  await scribe.close();
  await teardown();
});

const visitApp = (overrides: Parameters<typeof makeTestApp>[0] = {}) =>
  makeTestApp({ scribeAuth: scribe.auth, noteCounts: stores.noteCounts, logger, ...overrides });

const audioPost = (app: ReturnType<typeof visitApp>, body: BodyInit, type = 'audio/webm', withCookie = true) =>
  app.request(`${API}/scribe/transcribe`, {
    method: 'POST',
    headers: { Origin: SITE, 'Content-Type': type, ...(withCookie ? { Cookie: cookie } : {}) },
    body,
  });

const notePost = (app: ReturnType<typeof visitApp>, body: unknown) =>
  app.request(`${API}/scribe/note`, {
    method: 'POST',
    headers: { Origin: SITE, 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });

const goodNote = { transcript: TRANSCRIPT, noteStyle: 'soap', specialty: 'Family medicine' };

// The note stream as a list of events.
const eventsOf = async (res: Response) =>
  (await res.text())
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)));

it('visit routes need a signed-in scribe account', async () => {
  const res = await audioPost(visitApp(), SOME_AUDIO, 'audio/webm', false);
  expect(res.status).toBe(UNAUTHORIZED);
});

it('a recorded part comes back as words', async () => {
  const seen: Blob[] = [];
  const app = visitApp({ transcriber: { transcribe: async (audio) => { seen.push(audio); return 'Hello there.'; } } });
  const res = await audioPost(app, SOME_AUDIO);
  expect(res.status).toBe(OK);
  expect(await res.json()).toEqual({ text: 'Hello there.' });
  expect(seen[0].type).toBe('audio/webm');
});

it('a part that is not audio, empty, too big or over the limit is turned away', async () => {
  expect((await audioPost(visitApp(), 'x', 'text/plain')).status).toBe(UNSUPPORTED);
  expect((await audioPost(visitApp(), new Uint8Array())).status).toBe(INVALID);
  expect((await audioPost(visitApp(), new Uint8Array(MAX_SEGMENT_BYTES + 1))).status).toBe(TOO_LARGE);
  expect((await audioPost(visitApp({ segmentLimit: { take: async () => false } }), new Uint8Array([1]))).status).toBe(TOO_MANY);
  const failing = visitApp({ transcriber: { transcribe: async () => { throw new Error('down'); } } });
  expect((await audioPost(failing, new Uint8Array([1]))).status).toBe(BAD_GATEWAY);
});

it('a note streams back in the chosen style and counts toward the month', async () => {
  const router = fakeRouter({ texts: NOTE_PARTS });
  const res = await notePost(visitApp({ router }), { ...goodNote, clinicianNotes: 'BP 120/80' });
  expect(res.status).toBe(OK);
  const events = await eventsOf(res);
  expect(events.filter((event) => event.type === 'text').map((event) => event.text).join('')).toBe(NOTE_PARTS.join(''));
  expect(events.at(-1)).toEqual({ type: 'done', used: 1, limit: SCRIBE_FREE_NOTES_PER_MONTH });
  expect(router.lastReq.model).toBe('smart');
  expect(router.lastReq.messages).toEqual([
    { role: 'system', content: noteSystemPrompt('soap', 'Family medicine') },
    { role: 'user', content: noteUserPrompt(TRANSCRIPT, 'BP 120/80') },
  ]);
  const usage = await visitApp().request(`${API}/scribe/usage`, { headers: { Cookie: cookie } });
  expect(await usage.json()).toMatchObject({ used: 1, limit: SCRIBE_FREE_NOTES_PER_MONTH });
});

it('a failed note sends an error and does not count', async () => {
  const before = await stores.noteCounts.count((await sql`select id from scribe."user"`)[0].id, '2026-12');
  const res = await notePost(visitApp({ router: fakeRouter({ failBeforeFirstToken: true }) }), goodNote);
  expect((await eventsOf(res)).at(-1)).toEqual({ type: 'error', code: 'provider_failed' });
  const after = await stores.noteCounts.count((await sql`select id from scribe."user"`)[0].id, '2026-12');
  expect(after).toBe(before);
});

it('a note request outside the lists or empty is turned away', async () => {
  const app = visitApp({ router: fakeRouter({ texts: NOTE_PARTS }) });
  expect((await notePost(app, { ...goodNote, noteStyle: 'poem' })).status).toBe(INVALID);
  expect((await notePost(app, { ...goodNote, specialty: 'Wizardry' })).status).toBe(INVALID);
  expect((await notePost(app, { ...goodNote, transcript: '   ' })).status).toBe(INVALID);
});

it('the Free plan stops at its monthly limit', async () => {
  const full = visitApp({ router: fakeRouter({ texts: NOTE_PARTS }), noteCounts: { count: async () => SCRIBE_FREE_NOTES_PER_MONTH, add: async () => 0 } });
  const res = await notePost(full, goodNote);
  expect(res.status).toBe(TOO_MANY);
  expect(await res.json()).toEqual({ error: 'quota_exceeded', resetAt: '2027-01-01T00:00:00.000Z' });
});

it('no table holds visit words, and the log never does', async () => {
  const columns = await sql`select table_name, column_name from information_schema.columns where table_schema = 'scribe' and table_name = 'note_counts'`;
  expect(columns.map((row) => row.column_name).sort()).toEqual(['month', 'notes', 'user_id']);
  const log = logLines.join('');
  expect(log).not.toContain(SECRET_WORDS);
  expect(log).not.toContain('BP 120/80');
  expect(log).not.toContain('Hello there');
});
