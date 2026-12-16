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
    .toEqual(['profiles.plan', 'profiles.user_id', 'safety_counters.category', 'usage_daily.user_id']);
});
