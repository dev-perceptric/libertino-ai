import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { createStores } from './db.js';
import { setupTestDb, withUser } from '../test/pg.js';

let sql: Sql;
let teardown: () => Promise<void>;
let stores: ReturnType<typeof createStores>;
let gatewayUrl: string;
const uid = randomUUID();

beforeAll(async () => {
  const db = await setupTestDb();
  sql = db.sql;
  teardown = db.teardown;
  // The stores run as the gateway's own limited role, as in production.
  await sql.unsafe(`alter role libertino_gateway login password 'gateway-test'`);
  gatewayUrl = withUser(db.url, 'libertino_gateway', 'gateway-test');
  stores = createStores(gatewayUrl);
  await sql`insert into auth.users (id) values (${uid})`;
});

afterAll(async () => {
  await stores.close();
  await teardown();
});

it('new signup gets free plan; unknown user is free', async () => {
  expect((await sql`select plan from profiles where user_id = ${uid}`)[0]?.plan).toBe('free');
  expect(await stores.plans.getPlan(uid)).toBe('free');
  expect(await stores.plans.getPlan(randomUUID())).toBe('free');
});

it('pro row returns pro', async () => {
  const pro = randomUUID();
  await sql`insert into auth.users (id) values (${pro})`;
  await sql`update profiles set plan = 'pro' where user_id = ${pro}`;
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
  await expect(gw`update profiles set plan = 'pro' where user_id = ${uid}`).rejects.toThrow(/permission denied/);
  await gw.end();
});

it('no table in public has a text column that could hold messages', async () => {
  const cols = await sql`select table_name, column_name from information_schema.columns where table_schema='public' and data_type='text'`;
  expect(cols.map(c => `${c.table_name}.${c.column_name}`).sort()).toEqual(['profiles.plan', 'safety_counters.category']);
});
