import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Creation, MakeAnswer, ModelList } from '@libertino/contracts';
import { fakeGuard, fakeSafety, makeTestApp, silentLogger, TEST_TOKEN, TEST_USER_ID } from '../../test/fakes.js';
import { fakeOpenRouter, samples, type Sent, type Samples } from '../../test/openrouter.js';
import { setupTestDb } from '../../test/pg.js';
import { createLogger } from '../logger.js';
import { createCatalog } from './catalog.js';
import { downloadPublic } from './download.js';
import { createMaker } from './maker.js';
import { createMedia, type Media } from './media.js';
import { createStudioStore, type StudioStore } from './store.js';
import { createStudio } from './studio.js';

// The phone app's way in: the real app, database and files, with a stand-in for OpenRouter.

const CREDITS = 1000;
const MISSING = '00000000-0000-0000-0000-000000000000';

let db: Awaited<ReturnType<typeof setupTestDb>>;
let store: StudioStore;
let files: Samples;
let media: Media;
let dir: string;
let app: Hono;
let sent: Sent[];
let logged: string;

vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });
beforeAll(async () => {
  db = await setupTestDb();
  store = createStudioStore(db.sql);
  files = samples();
  dir = await mkdtemp(path.join(tmpdir(), 'libertino-make-'));
  media = createMedia(dir);
  await media.init();
});
afterAll(async () => {
  await db.teardown();
  await rm(dir, { recursive: true });
});
beforeEach(async () => {
  await db.sql`truncate creations, credit_entries, credit_balances, credit_checkouts`;
  const router = fakeOpenRouter(files);
  sent = router.sent;
  logged = '';
  const logger = createLogger(new Writable({ write: (chunk, _encoding, done) => { logged += String(chunk); done(); } }));
  const studio = createStudio({
    apiUrl: 'https://api.test', appUrl: 'https://app.test', catalog: createCatalog(router.fetch), maker: createMaker('k', router.fetch), media, store, guard: fakeGuard(), safety: fakeSafety(),
    download: downloadPublic, logger: silentLogger(), now: () => new Date(), card: true, crypto: true, pollMs: 5,
  });
  app = makeTestApp({ logger, studio, media, credits: store });
});

const ask = (at: string, init: RequestInit = {}) => app.request(at, { ...init, headers: { Authorization: `Bearer ${TEST_TOKEN}`, ...init.headers } });
const post = (at: string, body: unknown) => ask(at, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const addCredits = async () => store.purchase(await store.createCheckout(TEST_USER_ID, 'stripe', CREDITS / 100), TEST_USER_ID, CREDITS);
const finished = (id: string) => vi.waitFor(async () => {
  const creation = (await (await ask(`/v1/studio/creations/${id}`)).json()) as Creation;
  expect(creation.status).not.toBe('working');
  return creation;
}, { timeout: 20_000 });

describe('the model list', () => {
  it('has one usual model for each kind, and only what the app can make', async () => {
    const { models } = (await (await ask('/v1/studio/models')).json()) as ModelList;
    expect(models.filter((m) => m.isDefault).map((m) => m.kind).sort()).toEqual(['image', 'song', 'video', 'voice']);
    expect(new Set(models.map((m) => m.kind))).toEqual(new Set(['image', 'video', 'voice', 'song']));
    expect(models.every((m) => m.kind === 'voice' ? m.from === null : Number(m.from) >= 1)).toBe(true);
  });
  it('needs a login', async () => {
    for (const at of ['/v1/studio/models', `/v1/studio/creations/${MISSING}`]) expect((await app.request(at)).status).toBe(401);
    for (const at of ['/v1/studio/quote', '/v1/studio/creations']) expect((await app.request(at, { method: 'POST', body: '{}' })).status).toBe(401);
  });
});

describe('a price', () => {
  it('is given without the words, and costs nothing', async () => {
    await addCredits();
    const quote = await (await post('/v1/studio/quote', { kind: 'image', prompt: '' })).json();
    expect(quote).toEqual({ model: 'google/gemini-nano-banana-3', credits: expect.any(Number) });
    expect(await store.balance(TEST_USER_ID)).toBe(CREDITS);
    expect(sent).toEqual([]);
  });
  it('says in plain words what a model can’t do', async () => {
    const answer = await post('/v1/studio/quote', { kind: 'video', prompt: '', seconds: 7 });
    expect(answer.status).toBe(422);
    expect(await answer.json()).toMatchObject({ error: 'problem', message: expect.stringContaining('seconds') });
  });
});

describe('making something', () => {
  it('charges the price it quoted, and the result can start a video', async () => {
    await addCredits();
    const { credits } = (await (await post('/v1/studio/quote', { kind: 'image', prompt: '' })).json()) as { credits: number };
    const answer = await post('/v1/studio/creations', { kind: 'image', prompt: 'a red teapot' });
    expect(answer.status).toBe(202);
    const { creation, creditsLeft } = (await answer.json()) as MakeAnswer;
    expect([creation.credits, creditsLeft]).toEqual([credits, CREDITS - credits]);
    const picture = await finished(creation.id);
    expect(picture).toMatchObject({ kind: 'image', status: 'done', url: expect.stringContaining('/files/') });

    const video = (await (await post('/v1/studio/creations', { kind: 'video', prompt: 'it starts to steam', pictures: [picture.id] })).json()) as MakeAnswer;
    expect(await finished(video.creation.id)).toMatchObject({ kind: 'video', status: 'done' });
    expect(sent.find((s) => s.url.endsWith('/videos'))?.body.frame_images).toHaveLength(1);
    expect(logged).not.toContain('teapot');
    expect(logged).not.toContain('steam');
  });
  it('makes and charges once when the same tap arrives twice', async () => {
    await addCredits();
    const body = { id: randomUUID(), kind: 'image', prompt: 'a red teapot' };
    // Two at the same moment, and one later, as after a lost connection.
    const both = await Promise.all([post('/v1/studio/creations', body), post('/v1/studio/creations', body)]);
    const late = await post('/v1/studio/creations', body);
    const answers = (await Promise.all([...both, late].map((r) => r.json()))) as MakeAnswer[];
    expect(answers.map((a) => a.creation.id)).toEqual([body.id, body.id, body.id]);
    const { credits } = await finished(body.id);
    expect(await store.balance(TEST_USER_ID)).toBe(CREDITS - credits);
    expect(sent.filter((s) => s.url.endsWith('/images'))).toHaveLength(1);
    expect((await post('/v1/studio/creations', { ...body, id: 'not-an-id' })).status).toBe(422);
  });
  it('never hands over someone else’s creation by its id', async () => {
    await addCredits();
    const body = { id: randomUUID(), kind: 'song', prompt: 'a hymn' };
    await post('/v1/studio/creations', body);
    await finished(body.id);
    await db.sql`update creations set user_id = 'someone-else' where id = ${body.id}`;
    const before = await store.balance(TEST_USER_ID);
    expect((await post('/v1/studio/creations', body)).status).toBe(500);
    expect(await store.balance(TEST_USER_ID)).toBe(before);
  });
  it('makes voices and songs', async () => {
    await addCredits();
    for (const kind of ['voice', 'song']) {
      const { creation } = (await (await post('/v1/studio/creations', { kind, prompt: 'Good evening' })).json()) as MakeAnswer;
      expect(await finished(creation.id)).toMatchObject({ kind, status: 'done' });
    }
  });
  it('takes nothing when there aren’t enough credits, or no words', async () => {
    expect((await post('/v1/studio/creations', { kind: 'image', prompt: 'a red teapot' })).status).toBe(422);
    await addCredits();
    for (const body of [{ kind: 'image', prompt: '  ' }, { kind: 'image' }, { kind: 'poem', prompt: 'x' }, { kind: 'song', prompt: 'x'.repeat(6001) }]) {
      expect((await post('/v1/studio/creations', body)).status).toBe(422);
    }
    expect([await store.balance(TEST_USER_ID), sent.length]).toEqual([CREDITS, 0]);
  });
  it('shows a creation only to the person who made it', async () => {
    await addCredits();
    const { creation } = (await (await post('/v1/studio/creations', { kind: 'song', prompt: 'a hymn' })).json()) as MakeAnswer;
    await finished(creation.id);
    await db.sql`update creations set user_id = 'someone-else' where id = ${creation.id}`;
    for (const id of [creation.id, MISSING, 'not-an-id']) expect((await ask(`/v1/studio/creations/${id}`)).status).toBe(404);
  });
});
