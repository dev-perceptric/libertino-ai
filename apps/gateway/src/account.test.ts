import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestApp, TEST_TOKEN, TEST_USER_ID, testConfig } from '../test/fakes.js';
import { setupTestDb, withUser } from '../test/pg.js';
import type { AppDeps } from './app.js';
import { createStores } from './db.js';
import type { Social } from './social/social.js';
import { OrderProblem } from './studio/studio.js';

// Deleting an account, with the real database and the rights the server has on it.

const PASSWORD = 'gateway-test';
const OTHER = 'user_other';
const KEPT = ['credit_checkouts'];
const GONE = ['creations', 'credit_entries', 'credit_balances', 'social_posts', 'social_people', 'subscriptions', 'stripe_customers', 'usage_daily', 'profiles'];
let db: Awaited<ReturnType<typeof setupTestDb>>;
let stores: ReturnType<typeof createStores>;
let calls: string[];
let removed: string[];

beforeAll(async () => {
  db = await setupTestDb();
  await db.sql.unsafe(`alter role libertino_gateway with login password '${PASSWORD}'`);
  stores = createStores(withUser(db.url, 'libertino_gateway', PASSWORD));
});
afterAll(async () => { await stores.close(); await db.teardown(); });

const fill = async (user: string) => {
  await stores.studio.purchase(await stores.studio.createCheckout(user, 'stripe', 10), user, 1000);
  const made = await stores.studio.start({ userId: user, kind: 'image', source: 'model', model: 'm', credits: 7, costUsd: 0.01 }, 6);
  if (!made.ok) throw new Error('not started');
  await stores.studio.finish(made.id, { file: `${user}.png`, mime: 'image/png', bytes: 1, seconds: null, width: 1, height: 1 }, null);
  await stores.social.makeRef(user);
  await db.sql`insert into social_posts (user_id, accounts, goes_out_at) values (${user}, 1, now())`;
  await db.sql`insert into profiles (user_id) values (${user})`;
  await stores.billing.saveCustomer(user, `cus_${user}`);
  await stores.usage.record(user, '2026-12-16', { messages: 1, inputTokens: 1, outputTokens: 1 });
  await stores.billing.saveSubscription({ provider: 'stripe', externalId: `sub_${user}`, userId: user, status: 'active', periodEnd: new Date(Date.now() + 1e9), cancelAtPeriodEnd: false, eventAt: new Date(), product: 'creator', extraAccounts: 0 });
};
const rows = async (table: string, user: string) => (await db.sql`select 1 from ${db.sql(table)} where user_id = ${user}`).length;

beforeEach(async () => {
  await db.sql.unsafe(`truncate ${[...GONE, ...KEPT, 'apple_purchases'].join(', ')}`);
  [calls, removed] = [[], []];
  await fill(TEST_USER_ID);
  await fill(OTHER);
});

const appWith = (more: Partial<AppDeps> = {}) => makeTestApp({
  config: { ...testConfig, billing: { ...testConfig.billing, stripe: { secretKey: 'sk', webhookSecret: 'wh' } } },
  accounts: stores.accounts, credits: stores.studio,
  billingFetch: (async (url: string, init?: RequestInit) => { calls.push(`${init?.method} ${url}`); return Response.json({ status: 'active' }); }) as typeof fetch,
  social: { leave: async (id: string) => { calls.push(`leave ${id}`); } } as unknown as Social,
  media: { remove: async (files: string[]) => { removed.push(...files); } } as unknown as AppDeps['media'],
  ...more,
});
const erase = (app = appWith()) => app.request('/v1/account', { method: 'DELETE', headers: { Authorization: `Bearer ${TEST_TOKEN}` } });

describe('deleting an account', () => {
  it('ends the plan, signs out social accounts and deletes everything of that person only', async () => {
    expect((await erase()).status).toBe(204);
    const sub = `https://api.stripe.com/v1/subscriptions/sub_${TEST_USER_ID}`;
    expect(calls).toEqual([`GET ${sub}`, `DELETE ${sub}`, `leave ${TEST_USER_ID}`]);
    expect(removed).toEqual([`${TEST_USER_ID}.png`]);
    for (const table of GONE) expect([table, await rows(table, TEST_USER_ID), await rows(table, OTHER)]).toEqual([table, 0, 1 + Number(table === 'credit_entries')]);
    // What was paid stays on record.
    for (const table of KEPT) expect(await rows(table, TEST_USER_ID)).toBe(1);
    expect((await erase()).status).toBe(204);
  });
  it('waits while something is being made', async () => {
    await stores.studio.start({ userId: TEST_USER_ID, kind: 'image', source: 'model', model: 'm', credits: 7, costUsd: 0.01 }, 6);
    const answer = await erase();
    expect([answer.status, calls]).toEqual([422, []]);
    expect(await stores.accounts.remove(TEST_USER_ID)).toBeNull();
    expect(await rows('creations', TEST_USER_ID)).toBe(2);
  });
  it('deletes nothing when the plan or the social accounts can’t be stopped', async () => {
    const down = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    expect((await erase(appWith({ billingFetch: down }))).status).toBe(502);
    const stuck = { leave: async () => { throw new OrderProblem('later'); } } as unknown as Social;
    expect((await erase(appWith({ social: stuck }))).status).toBe(422);
    for (const table of GONE) expect(await rows(table, TEST_USER_ID)).toBeGreaterThan(0);
  });
  it('needs a login', async () => {
    expect((await appWith().request('/v1/account', { method: 'DELETE' })).status).toBe(401);
  });
});
