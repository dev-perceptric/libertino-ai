import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { Readable } from 'node:stream';
import type { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Creation, CreationList, CreditHistory } from '@libertino/contracts';
import { fakeGuard, fakeSafety, makeTestApp, silentLogger, TEST_TOKEN, TEST_USER_ID } from '../../test/fakes.js';
import { fakeOpenRouter, samples, type Samples } from '../../test/openrouter.js';
import { setupTestDb } from '../../test/pg.js';
import { loadConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { createCatalog } from './catalog.js';
import { isPublicAddress, downloadPublic } from './download.js';
import { createMaker } from './maker.js';
import { createMedia, type Media } from './media.js';
import { createStudioStore, type StudioStore } from './store.js';
import { createStudio } from './studio.js';
import { VIEWER_URI } from './viewer.js';

// The whole way through, as ChatGPT or Claude would come in: a real MCP client, the real app, a real database, real
// files, and a stand-in for OpenRouter.

const API = 'https://api.test';
const CONNECT_TOKEN = 'connected-app';
const STRIPE = 'whsec_test';
const IPN = 'ipn_test';
const config = loadConfig({
  DATABASE_URL: 'postgres://unused', REDIS_URL: 'redis://unused', CLERK_ISSUER: 'https://clerk.test', DEEPINFRA_API_KEY: 'x', OPENROUTER_API_KEY: 'x', PUBLIC_API_URL: API,
  APP_URL: 'https://app.test', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: STRIPE, NOWPAYMENTS_API_KEY: 'np', NOWPAYMENTS_IPN_SECRET: IPN,
});

let db: Awaited<ReturnType<typeof setupTestDb>>;
let store: StudioStore;
let files: Samples;
let media: Media;
let dir: string;
let app: Hono;
let payments: { url: string; body: string }[];
let logged: string;

// Real clips are cut here, which takes a while on a busy computer.
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });
beforeAll(async () => {
  db = await setupTestDb();
  store = createStudioStore(db.sql);
  files = samples();
  dir = await mkdtemp(path.join(tmpdir(), 'libertino-connect-'));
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
  payments = [];
  logged = '';
  const logger = createLogger(new Writable({ write: (chunk, _encoding, done) => { logged += String(chunk); done(); } }));
  const studio = createStudio({
    apiUrl: API, appUrl: 'https://app.test', catalog: createCatalog(router.fetch), maker: createMaker('k', router.fetch), media, store, guard: fakeGuard(), safety: fakeSafety(),
    download: async () => Readable.from([files.picture]), logger: silentLogger(), now: () => new Date(), card: true, crypto: true, pollMs: 5,
  });
  app = makeTestApp({
    config, logger, studio, media, credits: store, connectAuth: { verify: async (token) => (token === CONNECT_TOKEN ? { userId: TEST_USER_ID } : null) },
    billingFetch: (async (url: string, init: RequestInit) => {
      payments.push({ url: String(url), body: String(init.body) });
      return Response.json({ url: 'https://pay.test/1', invoice_url: 'https://pay.test/2' });
    }) as typeof fetch,
  });
});

const ask = (at: string, init: RequestInit = {}) => app.request(at, { ...init, headers: { Authorization: `Bearer ${TEST_TOKEN}`, ...init.headers } });
const buy = (dollars: number, way = 'card') => ask('/v1/studio/credits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dollars, way }) });
const checkoutId = async () => (await db.sql`select id from credit_checkouts order by created_at desc limit 1`)[0].id as string;
const stripe = (event: unknown) => {
  const raw = JSON.stringify(event);
  const t = Date.parse('2026-12-16T10:00:30Z') / 1000;
  return app.request('/billing/stripe', { method: 'POST', headers: { 'Stripe-Signature': `t=${t},v1=${createHmac('sha256', STRIPE).update(`${t}.${raw}`).digest('hex')}` }, body: raw });
};
const paid = async (dollars: number, more = {}) =>
  stripe({ id: 'evt_1', type: 'checkout.session.completed', created: 1, data: { object: { mode: 'payment', payment_status: 'paid', currency: 'usd', amount_subtotal: dollars * 100, client_reference_id: await checkoutId(), ...more } } });

const connect = async (at = '/mcp') => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${API}${at}`), {
    fetch: ((url: string | URL, init?: RequestInit) => app.request(String(url), init)) as typeof fetch,
    requestInit: { headers: { Authorization: `Bearer ${CONNECT_TOKEN}` } },
  }));
  return client;
};
type Result = { content: { type: string; text?: string }[]; structuredContent?: { creations: Creation[]; creditsLeft: number }; isError?: boolean };
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;

describe('buying credits', () => {
  it('sells $5 of credits once, without telling Stripe who bought them', async () => {
    expect(await (await buy(5)).json()).toEqual({ url: 'https://pay.test/1' });
    expect(payments[0].body).not.toContain(TEST_USER_ID);
    const form = new URLSearchParams(payments[0].body);
    expect([form.get('mode'), form.get('line_items[0][price_data][unit_amount]')]).toEqual(['payment', '500']);
    await paid(5);
    await paid(5);
    expect(await (await ask('/v1/studio')).json()).toEqual({ open: true, credits: 500, card: true, crypto: true, connectUrl: `${API}/mcp` });
  });
  it('adds nothing until the money is there, or when the amount is wrong', async () => {
    await buy(10);
    await paid(10, { payment_status: 'unpaid' });
    await paid(5);
    expect(await store.balance(TEST_USER_ID)).toBe(0);
    await stripe({ id: 'evt_2', type: 'checkout.session.async_payment_succeeded', created: 2, data: { object: { mode: 'payment', payment_status: 'paid', currency: 'usd', amount_subtotal: 1000, client_reference_id: await checkoutId() } } });
    expect(await store.balance(TEST_USER_ID)).toBe(1000);
  });
  it('takes refunded credits back', async () => {
    await buy(10);
    await paid(10);
    await stripe({ id: 'evt_3', type: 'charge.refunded', created: 3, data: { object: { amount_refunded: 400, metadata: { credit_checkout_id: await checkoutId() } } } });
    expect(await store.balance(TEST_USER_ID)).toBe(600);
  });
  it('takes crypto', async () => {
    expect(await (await buy(25, 'crypto')).json()).toEqual({ url: 'https://pay.test/2' });
    const body = JSON.stringify({ order_id: await checkoutId(), payment_id: 9, payment_status: 'finished', price_amount: 25, price_currency: 'usd' });
    const sign = createHmac('sha512', IPN).update(body).digest('hex');
    for (let i = 0; i < 2; i++) await app.request('/billing/nowpayments', { method: 'POST', headers: { 'x-nowpayments-sig': sign }, body });
    expect(await store.balance(TEST_USER_ID)).toBe(2500);
  });
  it('sells only the listed amounts', async () => {
    expect((await buy(1)).status).toBe(422);
  });
});

describe('connecting', () => {
  it('tells an app where to sign in', async () => {
    const refused = await app.request('/mcp', { method: 'POST', body: '{}' });
    expect(refused.status).toBe(401);
    const where = /resource_metadata="([^"]+)"/.exec(refused.headers.get('www-authenticate') ?? '')?.[1] ?? '';
    expect(where).toBe(`${API}/.well-known/oauth-protected-resource/mcp`);
    expect(await (await app.request(new URL(where).pathname)).json()).toMatchObject({ resource: `${API}/mcp`, authorization_servers: ['https://clerk.test'] });
  });
  it('keeps the chat’s own tokens and the apps’ tokens apart', async () => {
    expect((await app.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${TEST_TOKEN}` }, body: '{}' })).status).toBe(401);
    expect((await app.request('/v1/studio', { headers: { Authorization: `Bearer ${CONNECT_TOKEN}` } })).status).toBe(401);
  });
  it('lets any app’s page connect, but only ours use the account', async () => {
    const from = (at: string) => app.request(at, { method: 'OPTIONS', headers: { Origin: 'https://chat.example', 'Access-Control-Request-Method': 'POST' } });
    expect((await from('/mcp')).headers.get('access-control-allow-origin')).toBe('*');
    expect((await from('/v1/studio')).headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('using it from a chat', () => {
  beforeEach(async () => {
    await buy(10);
    await paid(10);
  });

  it('shows its tools, recipes and card', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'change_video', 'check_creation', 'check_price', 'edit_video', 'get_balance', 'get_recipe', 'import_file', 'list_creations', 'list_models', 'listen', 'make_image', 'make_song', 'make_video', 'make_voice', 'take_frame',
    ]);
    for (const tool of tools) expect(tool.inputSchema.type, tool.name).toBe('object');
    expect(client.getInstructions()).toContain('check_price');
    expect((await client.listPrompts()).prompts).toHaveLength(5);
    const card = await client.readResource({ uri: VIEWER_URI });
    expect(card.contents[0]).toMatchObject({ mimeType: 'text/html;profile=mcp-app' });
    expect((await call(client, 'get_recipe', { id: 'product_ad' })).content[0].text).toContain('edit_video');
    await client.close();
  });

  it('gives every tool a title and all three safety labels', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    for (const { name, title, annotations } of tools) {
      expect(title, name).toBeTruthy();
      for (const label of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) expect(annotations?.[label], `${name} ${label}`).toBeTypeOf('boolean');
    }
    await client.close();
  });

  it('never sends anyone in a chat to a payment page', async () => {
    const client = await connect();
    await db.sql`update credit_balances set credits = 1`;
    const short = await call(client, 'make_video', { prompt: 'waves', seconds: 8 });
    expect(short).toMatchObject({ isError: true });
    expect(short.content[0].text).toContain('there are 1 left');
    const said = [client.getInstructions(), JSON.stringify(await client.listTools()), short.content[0].text, (await call(client, 'get_balance')).content[0].text].join('\n');
    expect(said).not.toMatch(/studio\/credits|from \$\d|\$\d+ a month/);
    await client.close();
  });

  it('finds models and prices', async () => {
    const client = await connect();
    expect((await call(client, 'list_models', { kind: 'video', search: 'veo' })).content[0].text).toContain('google/veo-3.1-lite');
    expect((await call(client, 'list_models', { kind: 'voice', search: 'elevenlabs/eleven-v4' })).content[0].text).toContain('george');
    const price = await call(client, 'check_price', { image: { resolution: '4K' }, video: { seconds: 8 }, count: 2 });
    expect(price.content[0].text).toContain('Total for 2: 186 credits ($1.86). There are 1000 credits left.');
    await client.close();
  });

  it('goes from an idea to an edited video', async () => {
    const client = await connect();
    const picture = (await call(client, 'make_image', { prompt: 'a lighthouse', aspect: '9:16' }));
    expect(picture.structuredContent?.creations[0]).toMatchObject({ status: 'done', modelName: 'Nano Banana 3' });
    expect(picture.content.map((c) => c.type)).toEqual(['text', 'image']);
    const [first] = picture.structuredContent!.creations;
    const clip = (await call(client, 'make_video', { prompt: 'waves', seconds: 4, first_frame: first.id })).structuredContent!.creations[0];
    const voice = (await call(client, 'make_voice', { text: 'Once upon a time' })).structuredContent!.creations[0];
    const song = (await call(client, 'make_song', { prompt: 'soft piano' })).structuredContent!.creations[0];
    const film = await call(client, 'edit_video', { clips: [{ id: clip.id }, { id: first.id, seconds: 1 }], shape: '9:16', size: '720p', voiceover: { id: voice.id }, music: { id: song.id }, captions: 'auto' });
    expect(film.structuredContent!.creations[0]).toMatchObject({ status: 'done', width: 720, height: 1280, credits: 1 });
    expect(film.structuredContent!.creditsLeft).toBe(1000 - 7 - 36 - 1 - 18 - 1);
    expect((await call(client, 'list_creations')).structuredContent!.creations).toHaveLength(5);
    await client.close();
  });

  it('explains problems instead of breaking', async () => {
    const client = await connect();
    const wrong = await call(client, 'make_video', { prompt: 'x', seconds: 5 });
    expect(wrong).toMatchObject({ isError: true });
    expect(wrong.content[0].text).toContain('4, 6, 8 seconds');
    await client.close();
  });

  it('brings in a file attached to a chat', async () => {
    const client = await connect();
    const brought = await call(client, 'import_file', { file: { download_url: 'https://files.example/a', file_id: 'f1' } });
    expect(brought.structuredContent?.creations[0]).toMatchObject({ kind: 'image', status: 'done' });
    await client.close();
  });

  it('never logs words or file names', async () => {
    const client = await connect();
    const made = await call(client, 'make_image', { prompt: 'an unmistakable walrus' });
    await app.request(new URL(made.structuredContent!.creations[0].url!).pathname);
    await client.close();
    expect(logged).toContain('/files/*');
    expect(logged).not.toMatch(/walrus|[0-9a-f]{64}/);
  });
});

// Claude's directory takes no tool that makes pictures, video or audio with AI, so its listing has an address of its own.
describe('the connection in Claude’s directory', () => {
  const AT = '/mcp/social';
  beforeEach(async () => {
    await buy(10);
    await paid(10);
  });

  it('has its own sign-in details', async () => {
    const refused = await app.request(AT, { method: 'POST', body: '{}' });
    expect(refused.status).toBe(401);
    const where = /resource_metadata="([^"]+)"/.exec(refused.headers.get('www-authenticate') ?? '')?.[1] ?? '';
    expect(where).toBe(`${API}/.well-known/oauth-protected-resource/mcp/social`);
    expect(await (await app.request(new URL(where).pathname)).json()).toMatchObject({ resource: `${API}${AT}`, authorization_servers: ['https://clerk.test'] });
  });

  it('makes nothing with AI, and never mentions that it could', async () => {
    const client = await connect(AT);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['check_creation', 'edit_video', 'get_balance', 'import_file', 'list_creations', 'listen', 'take_frame']);
    for (const { name, title, annotations } of tools) {
      expect(title, name).toBeTruthy();
      for (const label of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) expect(annotations?.[label], `${name} ${label}`).toBeTypeOf('boolean');
    }
    expect(client.getServerCapabilities()?.prompts).toBeUndefined();
    const said = `${client.getInstructions()}\n${JSON.stringify(tools)}`;
    expect(said).not.toMatch(/make_|change_video|list_models|check_price|get_recipe|AI model|https:\/\/api\.test\/mcp/);
    expect(await call(client, 'make_image', { prompt: 'a lighthouse' }).then((r) => r.isError, () => true)).toBe(true);
    await client.close();
  });

  it('edits the person’s own files', async () => {
    const client = await connect(AT);
    const [picture] = (await call(client, 'import_file', { url: 'https://files.example/a' })).structuredContent!.creations;
    const film = await call(client, 'edit_video', { clips: [{ id: picture.id, seconds: 1 }], shape: '9:16', size: '720p' });
    expect(film.structuredContent!.creations[0]).toMatchObject({ kind: 'video', status: 'done', width: 720, height: 1280, credits: 0 });
    const frame = await call(client, 'take_frame', { video: film.structuredContent!.creations[0].id });
    expect(frame.structuredContent!.creations[0]).toMatchObject({ kind: 'image', status: 'done' });
    expect((await call(client, 'list_creations')).structuredContent!.creations).toHaveLength(3);
    await client.close();
  });

  it('doesn’t point to a tool it doesn’t have', async () => {
    const client = await connect(AT);
    await db.sql`update credit_balances set credits = 0`;
    const clip = (await (await ask('/v1/studio/upload', { method: 'POST', body: new Uint8Array(files.video) })).json()) as Creation;
    const heard = await call(client, 'listen', { id: clip.id, model: 'nobody/nothing' });
    expect(heard.isError).toBe(true);
    expect(heard.content[0].text).not.toMatch(/list_models|cheaper model/);
    await client.close();
  });
});

describe('credits', () => {
  it('come with their history, a page at a time', async () => {
    expect(await (await ask('/v1/studio/credits')).json()).toEqual({ lines: [], next: null, used: [] });
    await db.sql`insert into credit_entries (user_id, kind, ref, credits) select ${TEST_USER_ID}, 'spend', 'line-' || n, -2 from generate_series(1, 25) n`;
    const first = (await (await ask('/v1/studio/credits')).json()) as CreditHistory;
    expect([first.lines.length, first.used.reduce((n, h) => n + h.credits, 0)]).toEqual([24, 50]);
    const second = (await (await ask(`/v1/studio/credits?before=${first.next}`)).json()) as CreditHistory;
    expect([second.lines.length, second.next, second.used]).toEqual([1, null, []]);
    expect((await app.request('/v1/studio/credits')).status).toBe(401);
  });
});

describe('the gallery', () => {
  const upload = async (file: Buffer) => (await (await ask('/v1/studio/upload', { method: 'POST', body: new Uint8Array(file) })).json()) as Creation;

  it('shows, pages, serves and deletes creations', async () => {
    await buy(5);
    await paid(5);
    const video = await upload(files.video);
    for (let i = 0; i < 24; i++) await upload(files.picture);
    const first = (await (await ask('/v1/studio/creations')).json()) as CreationList;
    expect(first.creations).toHaveLength(24);
    const second = (await (await ask(`/v1/studio/creations?before=${first.next}`)).json()) as CreationList;
    expect(second).toMatchObject({ creations: [{ id: video.id }], next: null });

    const at = new URL(video.url!).pathname;
    const whole = await app.request(at);
    expect(Buffer.from(await whole.arrayBuffer()).equals(files.video)).toBe(true);
    expect(whole.headers.get('content-security-policy')).toContain('sandbox');
    const part = await app.request(at, { headers: { Range: 'bytes=10-19' } });
    expect([part.status, part.headers.get('content-range'), (await part.arrayBuffer()).byteLength]).toEqual([206, `bytes 10-19/${files.video.length}`, 10]);
    expect((await app.request(at, { headers: { Range: `bytes=${files.video.length}-` } })).status).toBe(416);
    expect((await app.request('/files/..%2F..%2Fetc%2Fpasswd')).status).toBe(404);

    expect((await ask(`/v1/studio/creations/${video.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await app.request(at)).status).toBe(404);
  });
  it('says why an upload didn’t work', async () => {
    const answer = await ask('/v1/studio/upload', { method: 'POST', body: 'hello' });
    expect([answer.status, ((await answer.json()) as { message: string }).message]).toEqual([422, expect.stringContaining('once credits have been added')]);
  });
  it('is closed until the server has its key', async () => {
    const closed = makeTestApp();
    const res = await closed.request('/v1/studio', { headers: { Authorization: `Bearer ${TEST_TOKEN}` } });
    expect(await res.json()).toMatchObject({ open: false, credits: 0 });
    expect((await closed.request('/mcp', { method: 'POST' })).status).toBe(503);
  });
});

describe('links people give', () => {
  it('knows public addresses from private ones', () => {
    for (const bad of ['127.0.0.1', '10.1.2.3', '172.18.0.2', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:0a00:0001::', 'x']) expect(isPublicAddress(bad), bad).toBe(false);
    for (const good of ['1.1.1.1', '149.56.19.140', '2606:4700::1111']) expect(isPublicAddress(good), good).toBe(true);
  });
  it('refuses anything but public https', async () => {
    for (const bad of ['http://example.com/a.png', 'file:///etc/passwd', 'https://127.0.0.1/a', 'https://localhost/a', 'https://[::1]/', 'https://user:pw@example.com/', 'https://example.com:8443/', 'nonsense']) {
      await expect(downloadPublic(bad), bad).rejects.toThrow();
    }
  });
});
