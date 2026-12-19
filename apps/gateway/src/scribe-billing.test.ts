import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import type { Sql } from 'postgres';
import { SCRIBE_FREE_NOTES_PER_MONTH, type ScribeBilling, type TeamInfo } from '@libertino/contracts';
import { setupTestDb, withUser } from '../test/pg.js';
import { fakeRouter, makeTestApp } from '../test/fakes.js';
import { loadConfig } from './config.js';
import { createScribeAuth } from './scribe-auth.js';
import { createStores } from './db.js';
import { createLogger } from './logger.js';
import type { Email } from './mail.js';

const API = 'https://api.libertino.chat';
const SITE = 'https://libertino.chat';
const OK = 200;
const FORBIDDEN = 403;
const CONFLICT = 409;
const INVALID = 422;
const UNAVAILABLE = 503;
const WEBHOOK_SECRET = 'whsec_scribe_test';
const MS_PER_SECOND = 1000;
const DAY_MS = 86_400_000;
const MONTH_DAYS = 30;
const PRO_MONTH_CENTS = '5900';
const TEAM_YEAR_CENTS = '66000';
const TEAM_SEATS = 3;
const TRIAL_DAYS = '7';
const TOO_MANY_SEATS = 51;
// "2026-12": the month stamp note counts use, the first 7 characters of an ISO date.
const MONTH_STAMP_LENGTH = 7;

const config = loadConfig({
  DATABASE_URL: 'postgres://unused',
  REDIS_URL: 'redis://unused',
  CLERK_ISSUER: 'https://clerk.test',
  DEEPINFRA_API_KEY: 'test-deepinfra-key',
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
});

let sql: Sql;
let teardown: () => Promise<void>;
let scribe: ReturnType<typeof createScribeAuth>;
let stores: ReturnType<typeof createStores>;
const sent: Email[] = [];
const invites: Email[] = [];
const cookies: Record<string, string> = {};
const logger = createLogger();

type Call = { url: string; body: string };
const stripeCalls: Call[] = [];
// Stripe stand-in: a checkout or portal call gets a URL back; reading a subscription gets `subscription`.
let subscription: Record<string, unknown> = {};
const stripeFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const call = { url: String(input), body: init.body ? String(init.body) : '' };
  stripeCalls.push(call);
  const data = call.url.includes('/subscriptions/') ? subscription : { url: 'https://checkout.stripe.test/s/abc' };
  return new Response(JSON.stringify(data), { status: OK, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const app = () =>
  makeTestApp({
    config,
    logger,
    now: () => new Date(),
    scribeAuth: scribe.auth,
    noteCounts: stores.noteCounts,
    scribeBilling: stores.scribeBilling,
    billingFetch: stripeFetch,
    scribeMailer: { send: async (email) => { invites.push(email); } },
    router: fakeRouter({ texts: ['## Summary\nFine.'] }),
  });

const authCall = (path: string, body?: unknown) =>
  makeTestApp({ scribeAuth: scribe.auth }).request(`${API}/api/auth${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Origin: SITE, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

// Signs up, opens the confirm link and keeps the session cookie.
const signUp = async (email: string, name: string) => {
  const before = sent.length;
  await authCall('/sign-up/email', { email, password: 'a long enough password', name });
  await vi.waitFor(() => expect(sent.length).toBe(before + 1));
  const link = new URL(sent[before].text.split('\n').find((line) => line.startsWith(API)) ?? '');
  const res = await authCall(`${link.pathname.replace('/api/auth', '')}${link.search}`);
  cookies[email] = res.headers.getSetCookie().map((line) => line.split(';')[0]).filter((pair) => !pair.endsWith('=')).join('; ');
};

const OWNER = 'owner@example.com';
const MEMBER = 'Member@Example.com';
const LATE = 'late@example.com';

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
  await signUp(OWNER, 'Dana Owner');
  await signUp(MEMBER.toLowerCase(), 'Max Member');
});

afterAll(async () => {
  await stores.close();
  await scribe.close();
  await teardown();
});

const get = (path: string, as = OWNER) => app().request(`${API}${path}`, { headers: { Origin: SITE, Cookie: cookies[as] ?? '' } });
const post = (path: string, body: unknown, as = OWNER) =>
  app().request(`${API}${path}`, {
    method: 'POST',
    headers: { Origin: SITE, 'Content-Type': 'application/json', Cookie: cookies[as] ?? '' },
    body: JSON.stringify(body),
  });

const billingOf = async (as = OWNER) => (await (await get('/scribe/billing', as)).json()) as ScribeBilling;
const formOf = (call: Call) => new URLSearchParams(call.body);

const webhook = (type: string, object: Record<string, unknown>, createdSeconds = Math.floor(Date.now() / MS_PER_SECOND)) => {
  const raw = JSON.stringify({ id: `evt_${type}_${createdSeconds}`, type, created: createdSeconds, data: { object } });
  const signature = createHmac('sha256', WEBHOOK_SECRET).update(`${createdSeconds}.${raw}`).digest('hex');
  return app().request(`${API}/billing/stripe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${createdSeconds},v1=${signature}` },
    body: raw,
  });
};

const monthAhead = () => Math.floor((Date.now() + MONTH_DAYS * DAY_MS) / MS_PER_SECOND);

it('a new account is on Free, can take the free week and can pay by card', async () => {
  expect(await billingOf()).toEqual({ plan: 'free', trialOpen: true, card: true });
});

it('Pro checkout asks Stripe for a monthly Pro subscription with a free week, and never sends an email', async () => {
  const res = await post('/scribe/billing/checkout', { plan: 'pro', period: 'month' });
  expect(res.status).toBe(OK);
  expect(await res.json()).toEqual({ url: 'https://checkout.stripe.test/s/abc' });
  const form = formOf(stripeCalls.at(-1) as Call);
  expect(form.get('line_items[0][quantity]')).toBe('1');
  expect(form.get('line_items[0][price_data][unit_amount]')).toBe(PRO_MONTH_CENTS);
  expect(form.get('subscription_data[trial_period_days]')).toBe(TRIAL_DAYS);
  expect(form.get('subscription_data[metadata][product]')).toBe('scribe');
  expect(form.get('success_url')).toBe(`${SITE}/scribe?upgraded=pro`);
  expect(stripeCalls.at(-1)?.body).not.toContain('example.com');
});

it('a bad plan, period or seat count is turned away', async () => {
  expect((await post('/scribe/billing/checkout', { plan: 'gold', period: 'month' })).status).toBe(INVALID);
  expect((await post('/scribe/billing/checkout', { plan: 'pro', period: 'week' })).status).toBe(INVALID);
  expect((await post('/scribe/billing/checkout', { plan: 'team', period: 'year', seats: 1 })).status).toBe(INVALID);
  expect((await post('/scribe/billing/checkout', { plan: 'team', period: 'year', seats: TOO_MANY_SEATS })).status).toBe(INVALID);
});

it('checkout says so when card payments are off', async () => {
  const off = { ...config, billing: { ...config.billing, stripe: null } };
  const res = await makeTestApp({ config: off, scribeAuth: scribe.auth, scribeBilling: stores.scribeBilling }).request(`${API}/scribe/billing/checkout`, {
    method: 'POST',
    headers: { Origin: SITE, 'Content-Type': 'application/json', Cookie: cookies[OWNER] },
    body: JSON.stringify({ plan: 'pro', period: 'month' }),
  });
  expect(res.status).toBe(UNAVAILABLE);
});

it('a paid Team checkout turns Team on with its seats, and notes have no limit', async () => {
  await post('/scribe/billing/checkout', { plan: 'team', period: 'year', seats: TEAM_SEATS });
  const form = formOf(stripeCalls.at(-1) as Call);
  expect(form.get('line_items[0][quantity]')).toBe(String(TEAM_SEATS));
  expect(form.get('line_items[0][price_data][unit_amount]')).toBe(TEAM_YEAR_CENTS);
  expect(form.get('subscription_data[trial_period_days]')).toBeNull();
  const checkoutId = form.get('client_reference_id');

  subscription = {
    id: 'sub_team',
    customer: 'cus_owner',
    status: 'active',
    cancel_at_period_end: false,
    metadata: { product: 'scribe', plan: 'team', checkout_id: checkoutId },
    items: { data: [{ current_period_end: monthAhead(), quantity: TEAM_SEATS }] },
  };
  const res = await webhook('checkout.session.completed', {
    client_reference_id: checkoutId,
    customer: 'cus_owner',
    subscription: 'sub_team',
    metadata: { product: 'scribe', checkout_id: checkoutId },
  });
  expect(res.status).toBe(OK);
  expect(await billingOf()).toMatchObject({ plan: 'team', role: 'owner', seats: TEAM_SEATS, renews: true, trialOpen: false });

  // Past the Free limit, a note is still written.
  const owner = (await sql`select id from scribe."user" where email = ${OWNER}`)[0].id as string;
  await sql`insert into scribe.note_counts (user_id, month, notes) values (${owner}, ${new Date().toISOString().slice(0, MONTH_STAMP_LENGTH)}, ${SCRIBE_FREE_NOTES_PER_MONTH})`;
  expect(await (await get('/scribe/usage')).json()).toMatchObject({ used: SCRIBE_FREE_NOTES_PER_MONTH, limit: null });
  const note = await post('/scribe/note', { transcript: 'Hello.', noteStyle: 'summary', specialty: 'Family medicine' });
  expect(await note.text()).toContain('"limit":null');
});

it('someone who already pays is sent to the billing page instead of a second checkout', async () => {
  expect((await post('/scribe/billing/checkout', { plan: 'pro', period: 'month' })).status).toBe(CONFLICT);
  expect((await post('/scribe/billing/portal', {})).status).toBe(OK);
  expect(formOf(stripeCalls.at(-1) as Call).get('customer')).toBe('cus_owner');
});

it('the Team owner adds seats by email; the member gets unlimited notes; seats run out', async () => {
  expect((await get('/scribe/team', MEMBER.toLowerCase())).status).toBe(FORBIDDEN);
  const added = await post('/scribe/team/members', { email: MEMBER });
  expect(await added.json()).toEqual({ seats: TEAM_SEATS, members: [{ email: 'member@example.com', joined: true }] });
  await vi.waitFor(() => expect(invites.map((email) => email.to)).toEqual(['member@example.com']));
  expect(invites[0].text).toContain('Dana Owner added you');

  expect(await billingOf(MEMBER.toLowerCase())).toMatchObject({ plan: 'team', role: 'member' });
  expect(await (await get('/scribe/usage', MEMBER.toLowerCase())).json()).toMatchObject({ limit: null });

  // Three seats: the owner and two others.
  expect((await post('/scribe/team/members', { email: LATE })).status).toBe(OK);
  expect((await post('/scribe/team/members', { email: 'fourth@example.com' })).status).toBe(CONFLICT);
  expect((await post('/scribe/team/members', { email: 'not an email' })).status).toBe(INVALID);
  expect((await post('/scribe/team/members', { email: OWNER })).status).toBe(INVALID);
});

it('a removed member goes back to Free', async () => {
  const res = await post('/scribe/team/members/remove', { email: MEMBER });
  expect(((await res.json()) as TeamInfo).members.map((member) => member.email)).toEqual([LATE]);
  expect(await billingOf(MEMBER.toLowerCase())).toMatchObject({ plan: 'free', trialOpen: true });
  expect(await (await get('/scribe/usage', MEMBER.toLowerCase())).json()).toMatchObject({ limit: SCRIBE_FREE_NOTES_PER_MONTH });
});

it('a cancelled subscription ends Team, and an older event never brings it back', async () => {
  const now = Math.floor(Date.now() / MS_PER_SECOND);
  const ended = { ...subscription, status: 'canceled' };
  expect((await webhook('customer.subscription.deleted', ended, now + 1)).status).toBe(OK);
  expect(await billingOf()).toMatchObject({ plan: 'free', trialOpen: false });
  await webhook('customer.subscription.updated', subscription, now - MONTH_DAYS);
  expect((await billingOf()).plan).toBe('free');
});

it('the server keeps no card details, only the plan', async () => {
  const columns = await sql`
    select table_name, column_name from information_schema.columns
    where table_schema = 'scribe' and table_name in ('subscriptions', 'checkouts', 'stripe_customers', 'team_members')
    order by table_name, column_name`;
  const names = columns.map((row) => `${row.table_name}.${row.column_name}`);
  const cardWords = ['card', 'last4', 'brand', 'address'];
  expect(names.filter((name) => cardWords.some((word) => name.includes(word)))).toEqual([]);
});
