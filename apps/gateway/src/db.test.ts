import { beforeAll, afterAll, it, expect } from 'vitest';
import postgres, { type Sql } from 'postgres';
import { createStores } from './db.js';
import { setupTestDb, withUser } from '../test/pg.js';

let sql: Sql;
let teardown: () => Promise<void>;
let stores: ReturnType<typeof createStores>;
let gatewayUrl: string;
// Clerk user ids, as the gateway gets them from session tokens.
const uid = 'user_2abcFree';
const pro = 'user_2abcPro';

beforeAll(async () => {
  const db = await setupTestDb();
  sql = db.sql;
  teardown = db.teardown;
  // The stores run as the gateway's own limited role, as in production.
  await sql.unsafe(`alter role libertino_gateway login password 'gateway-test'`);
  gatewayUrl = withUser(db.url, 'libertino_gateway', 'gateway-test');
  stores = createStores(gatewayUrl);
});

afterAll(async () => {
  await stores.close();
  await teardown();
});

it('a Clerk user with no profile row is on the free plan', async () => {
  expect(await stores.plans.getPlan(uid)).toBe('free');
});

it('a profile row with pro returns pro', async () => {
  await sql`insert into profiles (user_id, plan) values (${pro}, 'pro')`;
  expect(await stores.plans.getPlan(pro)).toBe('pro');
});

it('usage.record adds up within a day', async () => {
  await stores.usage.record(uid, '2026-12-16', { messages: 1, inputTokens: 10, outputTokens: 20 });
  await stores.usage.record(uid, '2026-12-16', { messages: 1, inputTokens: 5, outputTokens: 5 });
  expect(await sql`select messages, input_tokens, output_tokens from usage_daily where user_id=${uid}`)
    .toEqual([{ messages: 2, input_tokens: '15', output_tokens: '25' }]);
});

it('usage.record counts images apart from messages', async () => {
  await stores.usage.record(uid, '2026-12-17', { messages: 0, inputTokens: 0, outputTokens: 0, images: 1 });
  await stores.usage.record(uid, '2026-12-17', { messages: 1, inputTokens: 3, outputTokens: 4 });
  expect(await sql`select messages, images from usage_daily where user_id=${uid} and day='2026-12-17'`)
    .toEqual([{ messages: 1, images: 1 }]);
});

it('safety.increment counts without any user column', async () => {
  await stores.safety.increment('2026-12-16', 'S11'); await stores.safety.increment('2026-12-16', 'S11');
  expect((await sql`select count from safety_counters where category='S11'`)[0].count).toBe(2);
  expect((await sql`select column_name from information_schema.columns where table_name='safety_counters'`).map(r => r.column_name).sort())
    .toEqual(['category', 'count', 'day']);
});

it('gateway role cannot change plans', async () => {
  const gw = postgres(gatewayUrl, { max: 1 });
  await expect(gw`update profiles set plan = 'free' where user_id = ${pro}`).rejects.toThrow(/permission denied/);
  await expect(gw`insert into profiles (user_id, plan) values (${uid}, 'pro')`).rejects.toThrow(/permission denied/);
  await gw.end();
});

it('no table in public has a text column that could hold messages', async () => {
  const cols = await sql`select table_name, column_name from information_schema.columns where table_schema='public' and data_type='text'`;
  expect(cols.map(c => `${c.table_name}.${c.column_name}`).sort())
    .toEqual([
      'apple_purchases.transaction_id',
      'billing_events.event_id', 'billing_events.provider',
      'checkouts.period', 'checkouts.provider', 'checkouts.user_id',
      // `problem` holds one of the studio's own sentences and `file` a random name. Neither repeats a request.
      'creations.file', 'creations.kind', 'creations.mime', 'creations.model', 'creations.problem', 'creations.provider_job', 'creations.source', 'creations.status', 'creations.user_id',
      'credit_balances.user_id', 'credit_checkouts.provider', 'credit_checkouts.user_id', 'credit_entries.kind', 'credit_entries.ref', 'credit_entries.user_id',
      'profiles.plan', 'profiles.user_id', 'safety_counters.category',
      // `provider_id` is Post for Me's id for a post. The caption itself is never kept.
      'social_people.user_id', 'social_posts.provider_id', 'social_posts.user_id',
      'stripe_customers.customer_id', 'stripe_customers.user_id',
      'subscriptions.external_id', 'subscriptions.product', 'subscriptions.provider', 'subscriptions.status', 'subscriptions.user_id',
      'usage_daily.user_id',
    ]);
});

const DAY_MS = 86_400_000;
const at = (ms: number) => new Date(ms);

it('a checkout gets its own id, and the id leads back to the user and period', async () => {
  const id = await stores.billing.createCheckout('user_buyer', 'stripe', 'year');
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(await stores.billing.checkout(id)).toEqual({ userId: 'user_buyer', provider: 'stripe', period: 'year' });
  expect(await stores.billing.checkout('00000000-0000-0000-0000-000000000000')).toBeNull();
  expect(await stores.billing.checkout('not-a-uuid')).toBeNull();
});

it('a Stripe customer is saved once per user', async () => {
  expect(await stores.billing.customerFor('user_cust')).toBeNull();
  await stores.billing.saveCustomer('user_cust', 'cus_1');
  await stores.billing.saveCustomer('user_cust', 'cus_1');
  expect(await stores.billing.customerFor('user_cust')).toBe('cus_1');
  expect(await stores.billing.userForCustomer('cus_1')).toBe('user_cust');
});

it('a webhook event is handled only the first time', async () => {
  expect(await stores.billing.firstSeen('stripe', 'evt_1')).toBe(true);
  expect(await stores.billing.firstSeen('stripe', 'evt_1')).toBe(false);
  expect(await stores.billing.firstSeen('nowpayments', 'evt_1')).toBe(true);
});

it('an active card subscription gives Pro until its period ends; an older event never wins', async () => {
  const user = 'user_card';
  const end = new Date(Date.now() + 30 * DAY_MS);
  await stores.billing.saveSubscription({ provider: 'stripe', externalId: 'sub_1', userId: user, status: 'active', periodEnd: end, cancelAtPeriodEnd: false, eventAt: at(2000), product: 'pro', extraAccounts: 0 });
  expect(await stores.plans.getPlan(user)).toBe('pro');
  await stores.billing.saveSubscription({ provider: 'stripe', externalId: 'sub_1', userId: user, status: 'canceled', periodEnd: end, cancelAtPeriodEnd: false, eventAt: at(1000), product: 'pro', extraAccounts: 0 });
  expect(await stores.plans.getPlan(user)).toBe('pro');
  expect(await stores.billing.status(user)).toEqual({ plan: 'pro', source: 'stripe', periodEnd: end.toISOString(), renews: true });
  await stores.billing.saveSubscription({ provider: 'stripe', externalId: 'sub_1', userId: user, status: 'active', periodEnd: end, cancelAtPeriodEnd: true, eventAt: at(3000), product: 'pro', extraAccounts: 0 });
  expect(await stores.billing.status(user)).toMatchObject({ plan: 'pro', renews: false });
  await stores.billing.saveSubscription({ provider: 'stripe', externalId: 'sub_1', userId: user, status: 'canceled', periodEnd: end, cancelAtPeriodEnd: false, eventAt: at(4000), product: 'pro', extraAccounts: 0 });
  expect(await stores.plans.getPlan(user)).toBe('free');
  expect(await stores.billing.status(user)).toEqual({ plan: 'free' });
});

it('a subscription whose period has passed is free', async () => {
  await stores.billing.saveSubscription({ provider: 'stripe', externalId: 'sub_old', userId: 'user_lapsed', status: 'active', periodEnd: new Date(Date.now() - DAY_MS), cancelAtPeriodEnd: false, eventAt: at(1), product: 'pro', extraAccounts: 0 });
  expect(await stores.plans.getPlan('user_lapsed')).toBe('free');
});

it('crypto payments stack: a second payment starts where the first ends, and a resent payment adds nothing', async () => {
  const user = 'user_crypto';
  const first = await stores.billing.addPrepaid(user, 'pay_1', 31);
  const second = await stores.billing.addPrepaid(user, 'pay_2', 31);
  const again = await stores.billing.addPrepaid(user, 'pay_2', 31);
  expect(second.getTime() - first.getTime()).toBe(31 * DAY_MS);
  expect(again.getTime()).toBe(second.getTime());
  expect(await stores.plans.getPlan(user)).toBe('pro');
  expect(await stores.billing.status(user)).toEqual({ plan: 'pro', source: 'nowpayments', periodEnd: second.toISOString(), renews: false });
});

it('a hand-set Pro row shows as manual', async () => {
  expect(await stores.billing.status(pro)).toEqual({ plan: 'pro', source: 'manual', renews: false });
});
