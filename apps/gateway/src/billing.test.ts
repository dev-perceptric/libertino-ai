import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { BillingStatus } from '@libertino/contracts';
import { loadConfig } from './config.js';
import type { BillingStore, PaymentProvider, SubscriptionUpdate } from './db.js';
import { makeTestApp, TEST_TOKEN, TEST_USER_ID } from '../test/fakes.js';

const STRIPE_SECRET = 'whsec_test';
const IPN_SECRET = 'ipn_test';

const config = loadConfig({
  CHAT_OPEN: '1',
  DATABASE_URL: 'postgres://unused',
  REDIS_URL: 'redis://unused',
  CLERK_ISSUER: 'https://clerk.test',
  DEEPINFRA_API_KEY: 'test-deepinfra-key',
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_WEBHOOK_SECRET: STRIPE_SECRET,
  NOWPAYMENTS_API_KEY: 'np_test_x',
  NOWPAYMENTS_IPN_SECRET: IPN_SECRET,
});
const offConfig = { ...config, billing: { stripe: null, nowpayments: null, appUrl: config.billing.appUrl, apiUrl: config.billing.apiUrl } };

const CHECKOUT_ID = '7c0e1d2a-1111-4222-8333-444455556666';

const memoryBilling = () => {
  const state = {
    checkouts: new Map<string, { userId: string; provider: PaymentProvider; period: 'month' | 'year' }>(),
    customers: new Map<string, string>(),
    events: new Set<string>(),
    subs: [] as SubscriptionUpdate[],
    prepaid: [] as { userId: string; paymentId: string; days: number }[],
    status: { plan: 'free' } as BillingStatus,
  };
  const store: BillingStore & { state: typeof state } = {
    state,
    saveApplePlan: async () => {},
    createCheckout: async (userId, provider, period) => {
      state.checkouts.set(CHECKOUT_ID, { userId, provider, period });
      return CHECKOUT_ID;
    },
    checkout: async (id) => state.checkouts.get(id) ?? null,
    customerFor: async (userId) => state.customers.get(userId) ?? null,
    userForCustomer: async (customerId) => [...state.customers].find(([, c]) => c === customerId)?.[0] ?? null,
    saveCustomer: async (userId, customerId) => { state.customers.set(userId, customerId); },
    firstSeen: async (provider, id) => {
      const key = `${provider}:${id}`;
      const fresh = !state.events.has(key);
      state.events.add(key);
      return fresh;
    },
    saveSubscription: async (u) => { state.subs.push(u); },
    addPrepaid: async (userId, paymentId, days) => {
      if (!state.prepaid.some((p) => p.paymentId === paymentId)) state.prepaid.push({ userId, paymentId, days });
      return new Date('2027-01-17T00:00:00Z');
    },
    status: async () => state.status,
  };
  return store;
};

type Call = { url: string; method: string; headers: Record<string, string>; body: string };
const scriptedFetch = (answers: ((call: Call) => Response)[]) => {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
    const call = { url: String(input), method: init.method ?? 'GET', headers, body: init.body ? String(init.body) : '' };
    calls.push(call);
    const answer = answers.shift();
    if (!answer) throw new Error('no answer scripted');
    return answer(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
};
const ok = (data: unknown) => () => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });

const setup = (opts: { fetchAnswers?: ((call: Call) => Response)[]; off?: boolean } = {}) => {
  const billing = memoryBilling();
  const { fetchImpl, calls } = scriptedFetch(opts.fetchAnswers ?? []);
  const app = makeTestApp({ config: opts.off ? offConfig : config, billing, billingFetch: fetchImpl });
  return { app, billing, calls };
};

const authed = (body?: unknown): RequestInit => ({
  method: 'POST',
  headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

// Same clock as makeTestApp's now().
const TEST_NOW_SECONDS = Date.parse('2026-12-16T10:00:30Z') / 1000;
const nowSeconds = () => TEST_NOW_SECONDS;
const stripeSigned = (payload: unknown, opts: { secret?: string; t?: number } = {}) => {
  const raw = JSON.stringify(payload);
  const t = opts.t ?? nowSeconds();
  const sig = createHmac('sha256', opts.secret ?? STRIPE_SECRET).update(`${t}.${raw}`).digest('hex');
  return { method: 'POST', headers: { 'Stripe-Signature': `t=${t},v1=${sig}`, 'Content-Type': 'application/json' }, body: raw };
};

const sortDeep = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortDeep((value as Record<string, unknown>)[k])]))
    : value;
const ipnSigned = (payload: Record<string, unknown>, secret = IPN_SECRET) => {
  const sig = createHmac('sha512', secret).update(JSON.stringify(sortDeep(payload))).digest('hex');
  return { method: 'POST', headers: { 'x-nowpayments-sig': sig, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
};

describe('billing status', () => {
  it('needs a login and says which ways to pay are on', async () => {
    const { app, billing } = setup();
    expect((await app.request('/v1/billing/status')).status).toBe(401);
    billing.state.status = { plan: 'pro', source: 'stripe', periodEnd: '2027-01-17T00:00:00.000Z', renews: true };
    const res = await app.request('/v1/billing/status', { headers: { Authorization: `Bearer ${TEST_TOKEN}` } });
    expect(await res.json()).toEqual({ plan: 'pro', source: 'stripe', periodEnd: '2027-01-17T00:00:00.000Z', renews: true, card: true, crypto: true });
  });

  it('with no payment keys, both ways to pay are off', async () => {
    const { app } = setup({ off: true });
    const res = await app.request('/v1/billing/status', { headers: { Authorization: `Bearer ${TEST_TOKEN}` } });
    expect(await res.json()).toEqual({ plan: 'free', card: false, crypto: false });
  });
});

describe('card checkout', () => {
  it('opens Stripe Checkout for a monthly plan without sending the user id or email', async () => {
    const { app, calls, billing } = setup({ fetchAnswers: [ok({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' })] });
    const res = await app.request('/v1/billing/checkout', authed({ period: 'month' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_1' });
    expect(billing.state.checkouts.get(CHECKOUT_ID)).toEqual({ userId: TEST_USER_ID, provider: 'stripe', period: 'month' });
    const call = calls[0];
    expect(call.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(call.headers.authorization).toBe('Bearer sk_test_x');
    expect(call.headers['idempotency-key']).toBe(CHECKOUT_ID);
    const form = Object.fromEntries(new URLSearchParams(call.body));
    expect(form).toMatchObject({
      mode: 'subscription',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': '1800',
      'line_items[0][price_data][recurring][interval]': 'month',
      'line_items[0][price_data][product_data][name]': 'Libertino Pro',
      client_reference_id: CHECKOUT_ID,
      'subscription_data[metadata][checkout_id]': CHECKOUT_ID,
      success_url: 'https://app.libertino.chat/?pro=welcome',
      cancel_url: 'https://app.libertino.chat/',
    });
    expect(call.body).not.toContain(TEST_USER_ID);
    expect(form).not.toHaveProperty('customer_email');
  });

  it('a yearly plan is $180, and a returning customer reuses their Stripe customer', async () => {
    const { app, calls, billing } = setup({ fetchAnswers: [ok({ id: 'cs_2', url: 'https://checkout.stripe.com/x' })] });
    billing.state.customers.set(TEST_USER_ID, 'cus_9');
    await app.request('/v1/billing/checkout', authed({ period: 'year' }));
    const form = Object.fromEntries(new URLSearchParams(calls[0].body));
    expect(form['line_items[0][price_data][unit_amount]']).toBe('18000');
    expect(form['line_items[0][price_data][recurring][interval]']).toBe('year');
    expect(form.customer).toBe('cus_9');
  });

  it('refuses a bad period, and answers 503 when card payments are off', async () => {
    expect((await setup().app.request('/v1/billing/checkout', authed({ period: 'week' }))).status).toBe(422);
    const off = await setup({ off: true }).app.request('/v1/billing/checkout', authed({ period: 'month' }));
    expect(off.status).toBe(503);
    expect(await off.json()).toEqual({ error: 'billing_unavailable' });
  });

  it('a Stripe failure is a 502', async () => {
    const { app } = setup({ fetchAnswers: [() => new Response('{"error":{}}', { status: 400 })] });
    expect((await app.request('/v1/billing/checkout', authed({ period: 'month' }))).status).toBe(502);
  });
});

describe('manage subscription', () => {
  it('opens the Stripe portal for a customer', async () => {
    const { app, calls, billing } = setup({ fetchAnswers: [ok({ url: 'https://billing.stripe.com/p/session/x' })] });
    billing.state.customers.set(TEST_USER_ID, 'cus_9');
    const res = await app.request('/v1/billing/portal', authed());
    expect(await res.json()).toEqual({ url: 'https://billing.stripe.com/p/session/x' });
    expect(calls[0].url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({ customer: 'cus_9', return_url: 'https://app.libertino.chat/' });
  });

  it('someone who never paid by card gets 404', async () => {
    const res = await setup().app.request('/v1/billing/portal', authed());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'no_subscription' });
  });
});

describe('Stripe webhook', () => {
  const subscription = (over: Record<string, unknown> = {}) => ({
    id: 'sub_1',
    object: 'subscription',
    customer: 'cus_1',
    status: 'active',
    cancel_at_period_end: false,
    metadata: { checkout_id: CHECKOUT_ID },
    items: { data: [{ current_period_end: 1800000000 }] },
    ...over,
  });

  it('a finished checkout links the customer and turns Pro on at once', async () => {
    const { app, billing, calls } = setup({ fetchAnswers: [ok(subscription())] });
    billing.state.checkouts.set(CHECKOUT_ID, { userId: 'user_a', provider: 'stripe', period: 'month' });
    const event = { id: 'evt_1', type: 'checkout.session.completed', created: 1700000000, data: { object: { object: 'checkout.session', client_reference_id: CHECKOUT_ID, customer: 'cus_1', subscription: 'sub_1' } } };
    const res = await app.request('/billing/stripe', stripeSigned(event));
    expect(res.status).toBe(200);
    expect(billing.state.customers.get('user_a')).toBe('cus_1');
    expect(calls[0].url).toBe('https://api.stripe.com/v1/subscriptions/sub_1');
    expect(billing.state.subs).toEqual([{
      provider: 'stripe', externalId: 'sub_1', userId: 'user_a', status: 'active',
      periodEnd: new Date(1800000000 * 1000), cancelAtPeriodEnd: false, eventAt: new Date(1700000000 * 1000), product: 'pro', extraAccounts: 0,
    }]);
  });

  it('subscription updates find the user by customer; a deleted subscription is canceled', async () => {
    const { app, billing } = setup();
    billing.state.customers.set('user_b', 'cus_2');
    const updated = { id: 'evt_2', type: 'customer.subscription.updated', created: 1700000100, data: { object: subscription({ id: 'sub_2', customer: 'cus_2', metadata: {}, cancel_at_period_end: true, current_period_end: 1800000500 }) } };
    expect((await app.request('/billing/stripe', stripeSigned(updated))).status).toBe(200);
    const deleted = { id: 'evt_3', type: 'customer.subscription.deleted', created: 1700000200, data: { object: subscription({ id: 'sub_2', customer: 'cus_2', metadata: {}, status: 'canceled' }) } };
    expect((await app.request('/billing/stripe', stripeSigned(deleted))).status).toBe(200);
    expect(billing.state.subs.map((s) => [s.userId, s.status, s.cancelAtPeriodEnd, s.periodEnd.getTime()])).toEqual([
      ['user_b', 'active', true, 1800000500 * 1000],
      ['user_b', 'canceled', false, 1800000000 * 1000],
    ]);
  });

  it('rejects a bad or old signature and changes nothing', async () => {
    const { app, billing } = setup();
    const event = { id: 'evt_4', type: 'customer.subscription.updated', created: 1, data: { object: subscription() } };
    expect((await app.request('/billing/stripe', stripeSigned(event, { secret: 'wrong' }))).status).toBe(400);
    expect((await app.request('/billing/stripe', stripeSigned(event, { t: nowSeconds() - 3600 }))).status).toBe(400);
    expect((await app.request('/billing/stripe', { method: 'POST', body: JSON.stringify(event) })).status).toBe(400);
    expect(billing.state.subs).toEqual([]);
  });

  it('ignores other events and subscriptions it cannot place', async () => {
    const { app, billing } = setup();
    expect((await app.request('/billing/stripe', stripeSigned({ id: 'evt_5', type: 'invoice.paid', created: 1, data: { object: {} } }))).status).toBe(200);
    const stray = { id: 'evt_6', type: 'customer.subscription.updated', created: 1, data: { object: subscription({ customer: 'cus_unknown', metadata: {} }) } };
    expect((await app.request('/billing/stripe', stripeSigned(stray))).status).toBe(200);
    expect(billing.state.subs).toEqual([]);
  });

  it('answers 503 when card payments are off', async () => {
    const res = await setup({ off: true }).app.request('/billing/stripe', stripeSigned({ id: 'e', type: 'x', created: 1, data: { object: {} } }));
    expect(res.status).toBe(503);
  });
});

describe('crypto', () => {
  it('makes a NOWPayments invoice for one month that does not renew', async () => {
    const { app, calls, billing } = setup({ fetchAnswers: [ok({ id: '42', invoice_url: 'https://nowpayments.io/payment/?iid=42' })] });
    const res = await app.request('/v1/billing/crypto', authed({ period: 'month' }));
    expect(await res.json()).toEqual({ url: 'https://nowpayments.io/payment/?iid=42' });
    expect(billing.state.checkouts.get(CHECKOUT_ID)).toEqual({ userId: TEST_USER_ID, provider: 'nowpayments', period: 'month' });
    expect(calls[0].url).toBe('https://api.nowpayments.io/v1/invoice');
    expect(calls[0].headers['x-api-key']).toBe('np_test_x');
    expect(JSON.parse(calls[0].body)).toEqual({
      price_amount: 18,
      price_currency: 'usd',
      order_id: CHECKOUT_ID,
      order_description: 'Libertino Pro for 1 month. Does not renew.',
      ipn_callback_url: 'https://api.libertino.chat/billing/nowpayments',
      success_url: 'https://app.libertino.chat/?pro=welcome',
      cancel_url: 'https://app.libertino.chat/',
    });
    expect(calls[0].body).not.toContain(TEST_USER_ID);
  });

  it('a finished payment adds 31 days of Pro, once', async () => {
    const { app, billing } = setup();
    billing.state.checkouts.set(CHECKOUT_ID, { userId: 'user_c', provider: 'nowpayments', period: 'month' });
    const paid = { payment_id: 5077125051, payment_status: 'finished', order_id: CHECKOUT_ID, price_amount: 18, price_currency: 'usd', fee: { currency: 'btc', depositFee: 0 } };
    expect((await app.request('/billing/nowpayments', ipnSigned(paid))).status).toBe(200);
    expect((await app.request('/billing/nowpayments', ipnSigned(paid))).status).toBe(200);
    expect(billing.state.prepaid).toEqual([{ userId: 'user_c', paymentId: '5077125051', days: 31 }]);
  });

  it('a yearly payment adds 366 days', async () => {
    const { app, billing } = setup();
    billing.state.checkouts.set(CHECKOUT_ID, { userId: 'user_d', provider: 'nowpayments', period: 'year' });
    await app.request('/billing/nowpayments', ipnSigned({ payment_id: 9, payment_status: 'finished', order_id: CHECKOUT_ID, price_amount: 180, price_currency: 'usd' }));
    expect(billing.state.prepaid).toEqual([{ userId: 'user_d', paymentId: '9', days: 366 }]);
  });

  it('ignores unfinished payments, wrong amounts, and bad signatures', async () => {
    const { app, billing } = setup();
    billing.state.checkouts.set(CHECKOUT_ID, { userId: 'user_e', provider: 'nowpayments', period: 'year' });
    const base = { payment_id: 1, order_id: CHECKOUT_ID, price_currency: 'usd' };
    expect((await app.request('/billing/nowpayments', ipnSigned({ ...base, payment_status: 'waiting', price_amount: 180 }))).status).toBe(200);
    expect((await app.request('/billing/nowpayments', ipnSigned({ ...base, payment_status: 'finished', price_amount: 18 }))).status).toBe(200);
    expect((await app.request('/billing/nowpayments', ipnSigned({ ...base, payment_status: 'finished', price_amount: 180 }, 'wrong'))).status).toBe(400);
    expect(billing.state.prepaid).toEqual([]);
  });
});
