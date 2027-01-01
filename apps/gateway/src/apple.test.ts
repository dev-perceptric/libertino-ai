import type { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApple } from '../test/apple.js';
import { makeTestApp, TEST_TOKEN, TEST_USER_ID } from '../test/fakes.js';
import { setupTestDb, withUser } from '../test/pg.js';
import { AppleUnavailableError, createAppleReceipts, type AppleReceipts } from './apple.js';
import { createStores } from './db.js';
import type { Studio } from './studio/studio.js';

// Payments from the iPhone app: real signatures from a made-up Apple, and the real database with the server's own rights.

const PASSWORD = 'gateway-test';
const apple = makeApple();
const receipts = createAppleReceipts({ root: apple.root, askApple: false });
let db: Awaited<ReturnType<typeof setupTestDb>>;
let stores: ReturnType<typeof createStores>;
let app: Hono;

beforeAll(async () => {
  db = await setupTestDb();
  await db.sql.unsafe(`alter role libertino_gateway with login password '${PASSWORD}'`);
  stores = createStores(withUser(db.url, 'libertino_gateway', PASSWORD));
});
afterAll(async () => { await stores.close(); await db.teardown(); });
beforeEach(async () => {
  await db.sql`truncate apple_purchases, credit_checkouts, credit_entries, credit_balances`;
  app = appWith(receipts);
});

const appWith = (read: AppleReceipts) => makeTestApp({ credits: stores.studio, accounts: stores.accounts, studio: {} as Studio, apple: read });
const post = (at: string, body: unknown, on = app) => on.request(at, { method: 'POST', headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const begin = async (dollars = 10) => ((await (await post('/v1/studio/credits', { dollars, way: 'apple' })).json()) as { id: string }).id;
const payment = (checkout: string, more: Record<string, unknown> = {}) => apple.sign({
  transactionId: `t-${checkout}`, bundleId: 'chat.libertino.app', productId: 'chat.libertino.credits.1000', appAccountToken: checkout, quantity: 1, environment: 'Production', ...more,
});
const send = (transaction: string, on = app) => post('/v1/studio/credits/apple', { transaction }, on);
const balance = () => stores.studio.balance(TEST_USER_ID);

describe('credits bought in the iPhone app', () => {
  it('adds them once, however often and however fast the receipt arrives', async () => {
    const receipt = await payment(await begin());
    const answers = await Promise.all([send(receipt), send(receipt), send(receipt)]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(await (await send(receipt)).json()).toEqual({ credits: 1000 });
    expect((await stores.studio.lines(TEST_USER_ID, { limit: 5 })).map((l) => [l.kind, l.credits, l.way])).toEqual([['purchase', 1000, 'apple']]);
  });
  it('takes Apple’s capital letters in the checkout id', async () => {
    expect((await send(await payment((await begin()).toUpperCase()))).status).toBe(200);
  });
  it('turns down receipts that don’t fit', async () => {
    const id = await begin();
    const stranger = makeApple();
    const bad = [
      'nonsense', 'a.b.c',
      await stranger.sign({ transactionId: 'x', bundleId: 'chat.libertino.app', productId: 'chat.libertino.credits.1000', appAccountToken: id, environment: 'Production' }),
      await payment(id, { bundleId: 'com.other.app' }),
      // A small pack paid for, a big one asked for, and several at once.
      await payment(id, { productId: 'chat.libertino.credits.500' }),
      await payment(id, { quantity: 5 }),
      await payment(id, { appAccountToken: undefined }),
      await payment('00000000-0000-0000-0000-000000000000'),
      await payment(await stores.studio.createCheckout(TEST_USER_ID, 'stripe', 10)),
      // Xcode's own test payments carry no real signature.
      await payment(id, { environment: 'Xcode' }),
    ];
    for (const receipt of bad) expect((await send(receipt)).status).toBe(400);
    expect(await balance()).toBe(0);
  });
  it('uses a checkout for one payment only', async () => {
    const id = await begin();
    await send(await payment(id));
    expect((await send(await payment(id, { transactionId: 'another' }))).status).toBe(400);
    const second = await begin();
    expect((await send(await payment(second, { transactionId: `t-${id}` }))).status).toBe(400);
    expect(await balance()).toBe(1000);
  });
  it('limits what test payments add, and not real ones', async () => {
    const test = { environment: 'Sandbox' };
    expect((await send(await payment(await begin(50), { ...test, productId: 'chat.libertino.credits.5000' }))).status).toBe(200);
    expect(await balance()).toBe(1000);
    expect((await send(await payment(await begin(), test))).status).toBe(200);
    expect(await balance()).toBe(1000);
    await send(await payment(await begin()));
    expect(await balance()).toBe(2000);
  });
  it('keeps the payment open when Apple can’t be asked', async () => {
    const busy = appWith({ read: async () => { throw new AppleUnavailableError(); } });
    expect((await send('x', busy)).status).toBe(503);
  });
  it('takes credits back after a refund, once, and never for a made-up notice', async () => {
    const id = await begin();
    await send(await payment(id));
    const notice = async (transaction: string) => app.request('/billing/apple', { method: 'POST', body: JSON.stringify({ signedPayload: await apple.sign({ notificationType: 'REFUND', data: { signedTransactionInfo: transaction } }) }) });
    const fake = await makeApple().sign({ transactionId: `t-${id}`, bundleId: 'chat.libertino.app', productId: 'chat.libertino.credits.1000', appAccountToken: id, environment: 'Production', revocationDate: 1 });
    expect((await notice(fake)).status).toBe(400);
    expect(await balance()).toBe(1000);
    const refunded = await payment(id, { revocationDate: Date.now() });
    for (let i = 0; i < 2; i++) expect((await notice(refunded)).status).toBe(200);
    expect(await balance()).toBe(0);
    // The old receipt can't add them again.
    await send(await payment(id));
    expect(await balance()).toBe(0);
  });
  it('thanks Apple for notices it has no use for', async () => {
    const test = await app.request('/billing/apple', { method: 'POST', body: JSON.stringify({ signedPayload: await apple.sign({ notificationType: 'TEST', data: {} }) }) });
    expect(test.status).toBe(200);
  });
  it('reads Apple’s real root certificate', () => { expect(() => createAppleReceipts()).not.toThrow(); });
});
