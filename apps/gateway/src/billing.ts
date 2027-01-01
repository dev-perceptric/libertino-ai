import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, Handler } from 'hono';
import { BILLING_PERIODS, CREDIT_AMOUNTS, CREDITS_PER_DOLLAR, PREPAID_DAYS, PRO_PRICE_CENTS, type BillingInfo, type BillingPeriod, type SocialPlanId } from '@libertino/contracts';
import { z } from 'zod';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';

// Payments for Pro, credits and the social plans (social/routes.ts). Card plans are Stripe subscriptions; crypto payments are one-off NOWPayments invoices that each
// buy a fixed stretch of Pro. Payment providers only ever see a checkout id, never a user id or email.
// Webhooks change plans; they are checked by signature and safe to receive twice.

const STRIPE_API = 'https://api.stripe.com/v1';
const NOWPAYMENTS_API = 'https://api.nowpayments.io/v1';
const PRODUCT_NAME = 'Libertino Pro';
const CENTS_PER_DOLLAR = 100;
const MS_PER_SECOND = 1000;
// Stripe's own default: a signed webhook older than 5 minutes is refused.
const STRIPE_TOLERANCE_SECONDS = 300;
const PROVIDER_TIMEOUT_MS = 20_000;
const HTTP = { badRequest: 400, notFound: 404, unprocessable: 422, serverError: 500, badGateway: 502, unavailable: 503 } as const;
const PERIOD_WORDS: Record<BillingPeriod, string> = { month: '1 month', year: '1 year' };

const PeriodSchema = z.object({ period: z.enum(BILLING_PERIODS) });

const welcomeUrl = (deps: AppDeps) => `${deps.config.billing.appUrl}/?pro=welcome`;
const chatUrl = (deps: AppDeps) => `${deps.config.billing.appUrl}/`;

export class ProviderError extends Error {}

const unavailable = (c: Context) => c.json({ error: 'billing_unavailable' }, HTTP.unavailable);

const readPeriod = async (c: Context): Promise<BillingPeriod | null> => {
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = PeriodSchema.safeParse(body);
  return parsed.success ? parsed.data.period : null;
};

export const stripeCall = async (deps: AppDeps, path: string, form?: Record<string, string>, idempotencyKey?: string, method: 'GET' | 'POST' | 'DELETE' = form ? 'POST' : 'GET') => {
  const stripe = deps.config.billing.stripe;
  if (!stripe) throw new ProviderError('stripe is off');
  const response = await deps.billingFetch(`${STRIPE_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${stripe.secretKey}`,
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!response.ok) throw new ProviderError(`stripe answered ${response.status}`);
  return response.json() as Promise<Record<string, unknown>>;
};

export const redirectOrFail = async (c: Context, deps: AppDeps, make: () => Promise<string>) => {
  try {
    return c.json({ url: await make() });
  } catch {
    deps.logger.error({ msg: 'billing', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP.badGateway);
  }
};

type Invoice = { dollars: number; orderId: string; description: string; thanks: string; back: string; apiUrl: string };
const cryptoInvoice = async (deps: AppDeps, i: Invoice): Promise<string> => {
  const response = await deps.billingFetch(`${NOWPAYMENTS_API}/invoice`, {
    method: 'POST',
    headers: { 'x-api-key': deps.config.billing.nowpayments?.apiKey ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      price_amount: i.dollars,
      price_currency: 'usd',
      order_id: i.orderId,
      order_description: i.description,
      ipn_callback_url: `${i.apiUrl}/billing/nowpayments`,
      success_url: i.thanks,
      cancel_url: i.back,
    }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!response.ok) throw new ProviderError(`nowpayments answered ${response.status}`);
  const invoice = (await response.json()) as { invoice_url?: string };
  if (!invoice.invoice_url) throw new ProviderError('no invoice url');
  return invoice.invoice_url;
};

export const createStatusRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const status = await deps.billing.status(c.get('userId'));
  const info: BillingInfo = { ...status, card: Boolean(deps.config.billing.stripe), crypto: Boolean(deps.config.billing.nowpayments) };
  return c.json(info);
};

export const createCheckoutRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  if (!deps.config.billing.stripe) return unavailable(c);
  const period = await readPeriod(c);
  if (!period) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const userId = c.get('userId');
  const checkoutId = await deps.billing.createCheckout(userId, 'stripe', period);
  const customer = await deps.billing.customerFor(userId);
  return redirectOrFail(c, deps, async () => {
    const session = await stripeCall(deps, '/checkout/sessions', {
      mode: 'subscription',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(PRO_PRICE_CENTS[period]),
      'line_items[0][price_data][recurring][interval]': period,
      'line_items[0][price_data][product_data][name]': PRODUCT_NAME,
      client_reference_id: checkoutId,
      'subscription_data[metadata][checkout_id]': checkoutId,
      allow_promotion_codes: 'true',
      success_url: welcomeUrl(deps),
      cancel_url: chatUrl(deps),
      ...(customer ? { customer } : {}),
    }, checkoutId);
    return String(session.url);
  });
};

export const createPortalRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  if (!deps.config.billing.stripe) return unavailable(c);
  const customer = await deps.billing.customerFor(c.get('userId'));
  if (!customer) return c.json({ error: 'no_subscription' }, HTTP.notFound);
  const back = c.req.query('from') === 'studio' ? `${deps.config.billing.appUrl}/studio/social` : chatUrl(deps);
  return redirectOrFail(c, deps, async () => {
    const session = await stripeCall(deps, '/billing_portal/sessions', { customer, return_url: back });
    return String(session.url);
  });
};

export const createCryptoRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  if (!deps.config.billing.nowpayments) return unavailable(c);
  const period = await readPeriod(c);
  if (!period) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const checkoutId = await deps.billing.createCheckout(c.get('userId'), 'nowpayments', period);
  return redirectOrFail(c, deps, () => cryptoInvoice(deps, {
    dollars: PRO_PRICE_CENTS[period] / CENTS_PER_DOLLAR, orderId: checkoutId, description: `${PRODUCT_NAME} for ${PERIOD_WORDS[period]}. Does not renew.`,
    thanks: welcomeUrl(deps), back: chatUrl(deps), apiUrl: deps.config.billing.apiUrl,
  }));
};

// ---- Credits for the studio: one payment, nothing that renews ----

const CREDITS_NAME = 'Libertino credits';
const CreditsSchema = z.object({ dollars: z.number().refine((n) => (CREDIT_AMOUNTS as readonly number[]).includes(n)), way: z.enum(['card', 'crypto', 'apple']) });

export const createCreditsRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = CreditsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const { dollars, way } = parsed.data;
  const { stripe, nowpayments, appUrl, apiUrl } = deps.config.billing;
  if (deps.studio && way === 'apple') return c.json({ id: await deps.credits.createCheckout(c.get('userId'), 'apple', dollars) });
  if (!deps.studio || !(way === 'card' ? stripe : nowpayments)) return unavailable(c);
  const checkoutId = await deps.credits.createCheckout(c.get('userId'), way === 'card' ? 'stripe' : 'nowpayments', dollars);
  const [thanks, back] = [`${appUrl}/studio/credits?paid=1`, `${appUrl}/studio/credits`];
  const words = `${dollars * CREDITS_PER_DOLLAR} credits`;
  if (way === 'card') {
    return redirectOrFail(c, deps, async () => {
      const session = await stripeCall(deps, '/checkout/sessions', {
        mode: 'payment',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'usd',
        'line_items[0][price_data][unit_amount]': String(dollars * CENTS_PER_DOLLAR),
        'line_items[0][price_data][product_data][name]': `${CREDITS_NAME}: ${words}`,
        client_reference_id: checkoutId,
        'payment_intent_data[metadata][credit_checkout_id]': checkoutId,
        success_url: thanks,
        cancel_url: back,
      }, checkoutId);
      return String(session.url);
    });
  }
  return redirectOrFail(c, deps, () => cryptoInvoice(deps, { dollars, orderId: checkoutId, description: `${CREDITS_NAME}: ${words}`, thanks, back, apiUrl }));
};

// Adds the credits for a paid Stripe checkout. True when the checkout was for credits.
const onCreditsPaid = async (deps: AppDeps, session: Record<string, unknown>): Promise<boolean> => {
  if (session.mode !== 'payment') return false;
  const checkoutId = String(session.client_reference_id ?? '');
  const checkout = await deps.credits.checkout(checkoutId);
  // Some ways to pay settle later; Stripe then sends another event once the money is there.
  const paid = session.payment_status === 'paid' && session.currency === 'usd' && session.amount_subtotal === (checkout?.dollars ?? 0) * CENTS_PER_DOLLAR;
  if (checkout?.provider === 'stripe' && paid) await deps.credits.purchase(checkoutId, checkout.userId, checkout.dollars * CREDITS_PER_DOLLAR);
  return true;
};

const onChargeRefunded = async (deps: AppDeps, charge: Record<string, unknown>) => {
  const checkoutId = String((charge.metadata as Record<string, unknown> | undefined)?.credit_checkout_id ?? '');
  const checkout = await deps.credits.checkout(checkoutId);
  // A cent refunded is a credit taken back.
  if (checkout) await deps.credits.reverse(checkoutId, checkout.userId, Number(charge.amount_refunded));
};

// ---- Stripe webhook ----

const sameHex = (a: string, b: string): boolean => {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
};

export const stripeSignatureOk = (raw: string, header: string, secret: string, nowSeconds: number): boolean => {
  const parts = header.split(',').map((part) => part.split('='));
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value ?? '');
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > STRIPE_TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return signatures.some((signature) => sameHex(signature, expected));
};

export type StripeSubscription = {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  metadata?: { checkout_id?: string };
  items?: { data?: { id: string; quantity?: number; current_period_end?: number; price?: { product?: string } }[] };
};

type StripeEvent = { id: string; type: string; created: number; data: { object: Record<string, unknown> } };

// Newer Stripe API versions keep the period end on the subscription's items.
const periodEndOf = (sub: StripeSubscription): Date =>
  new Date((sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? 0) * MS_PER_SECOND);

const userForSubscription = async (deps: AppDeps, sub: StripeSubscription): Promise<string | null> => {
  const checkoutId = sub.metadata?.checkout_id;
  const checkout = checkoutId ? await deps.billing.checkout(checkoutId) : null;
  return checkout?.userId ?? deps.billing.userForCustomer(sub.customer);
};

// Our products at Stripe. A subscription is for whatever its lines say, however it was bought or changed since.
export const STRIPE_PRODUCTS = { creator: 'libertino-creator', agency: 'libertino-agency', extra: 'libertino-extra-account' } as const;
export const lineFor = (sub: StripeSubscription, product: keyof typeof STRIPE_PRODUCTS) => sub.items?.data?.find((item) => item.price?.product === STRIPE_PRODUCTS[product]);
const boughtIn = (sub: StripeSubscription): { product: 'pro' | SocialPlanId; extraAccounts: number } => {
  const product = lineFor(sub, 'agency') ? 'agency' : lineFor(sub, 'creator') ? 'creator' : 'pro';
  return { product, extraAccounts: product === 'agency' ? lineFor(sub, 'extra')?.quantity ?? 0 : 0 };
};

export const saveStripeSubscription = async (deps: AppDeps, sub: StripeSubscription, eventAt: Date, deleted: boolean) => {
  const userId = await userForSubscription(deps, sub);
  if (!userId) {
    deps.logger.info({ msg: 'billing', code: 'unknown_customer' });
    return;
  }
  await deps.billing.saveSubscription({
    provider: 'stripe',
    externalId: sub.id,
    userId,
    status: deleted ? 'canceled' : sub.status,
    periodEnd: periodEndOf(sub),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end) && !deleted,
    eventAt,
    ...boughtIn(sub),
  });
};

const onCheckoutCompleted = async (deps: AppDeps, session: Record<string, unknown>, eventAt: Date) => {
  if (await onCreditsPaid(deps, session)) return;
  const checkout = await deps.billing.checkout(String(session.client_reference_id ?? ''));
  if (!checkout || typeof session.customer !== 'string') return;
  await deps.billing.saveCustomer(checkout.userId, session.customer);
  if (typeof session.subscription !== 'string') return;
  // Turn Pro on now instead of waiting for the subscription's own event.
  const sub = (await stripeCall(deps, `/subscriptions/${encodeURIComponent(session.subscription)}`)) as unknown as StripeSubscription;
  await saveStripeSubscription(deps, sub, eventAt, false);
};

const STRIPE_HANDLERS: Record<string, (deps: AppDeps, object: Record<string, unknown>, eventAt: Date) => Promise<void>> = {
  'checkout.session.completed': onCheckoutCompleted,
  'checkout.session.async_payment_succeeded': async (deps, object) => { await onCreditsPaid(deps, object); },
  'charge.refunded': (deps, object) => onChargeRefunded(deps, object),
  'customer.subscription.created': (deps, object, eventAt) => saveStripeSubscription(deps, object as unknown as StripeSubscription, eventAt, false),
  'customer.subscription.updated': (deps, object, eventAt) => saveStripeSubscription(deps, object as unknown as StripeSubscription, eventAt, false),
  'customer.subscription.deleted': (deps, object, eventAt) => saveStripeSubscription(deps, object as unknown as StripeSubscription, eventAt, true),
};

export const createStripeWebhook = (deps: AppDeps): Handler => async (c) => {
  const stripe = deps.config.billing.stripe;
  if (!stripe) return unavailable(c);
  const raw = await c.req.text();
  const nowSeconds = Math.floor(deps.now().getTime() / MS_PER_SECOND);
  if (!stripeSignatureOk(raw, c.req.header('stripe-signature') ?? '', stripe.webhookSecret, nowSeconds)) {
    return c.json({ error: 'bad_signature' }, HTTP.badRequest);
  }
  const event = JSON.parse(raw) as StripeEvent;
  const handler = STRIPE_HANDLERS[event.type];
  try {
    if (handler) await handler(deps, event.data.object, new Date(event.created * MS_PER_SECOND));
    await deps.billing.firstSeen('stripe', event.id);
  } catch {
    // A 500 makes Stripe send the event again later. Every step above is safe to repeat.
    deps.logger.error({ msg: 'billing', code: 'stripe_webhook_failed' });
    return c.json({ error: 'retry' }, HTTP.serverError);
  }
  return c.json({ received: true });
};

// ---- NOWPayments webhook (IPN) ----

const sortDeep = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortDeep((value as Record<string, unknown>)[key])]))
    : value;

// NOWPayments signs the body with its keys sorted. Their older examples sorted only the top level, so accept both.
export const ipnSignatureOk = (body: Record<string, unknown>, header: string, secret: string): boolean => {
  const sign = (text: string) => createHmac('sha512', secret).update(text).digest('hex');
  const deep = sign(JSON.stringify(sortDeep(body)));
  const shallow = sign(JSON.stringify(body, Object.keys(body).sort()));
  return sameHex(header, deep) || sameHex(header, shallow);
};

type IpnBody = { payment_id?: unknown; payment_status?: unknown; order_id?: unknown; price_amount?: unknown; price_currency?: unknown };

export const createNowPaymentsWebhook = (deps: AppDeps): Handler => async (c) => {
  const nowpayments = deps.config.billing.nowpayments;
  if (!nowpayments) return unavailable(c);
  const body = (await c.req.json().catch(() => null)) as (IpnBody & Record<string, unknown>) | null;
  if (!body || !ipnSignatureOk(body, c.req.header('x-nowpayments-sig') ?? '', nowpayments.ipnSecret)) {
    return c.json({ error: 'bad_signature' }, HTTP.badRequest);
  }
  if (body.payment_status !== 'finished') return c.json({ received: true });
  const orderId = String(body.order_id ?? '');
  const credits = await deps.credits.checkout(orderId);
  if (credits?.provider === 'nowpayments' && Number(body.price_amount) === credits.dollars && body.price_currency === 'usd') {
    try {
      await deps.credits.purchase(orderId, credits.userId, credits.dollars * CREDITS_PER_DOLLAR);
      return c.json({ received: true });
    } catch {
      deps.logger.error({ msg: 'billing', code: 'ipn_failed' });
      return c.json({ error: 'retry' }, HTTP.serverError);
    }
  }
  const checkout = await deps.billing.checkout(orderId);
  const expected = checkout ? PRO_PRICE_CENTS[checkout.period] / CENTS_PER_DOLLAR : null;
  if (!checkout || checkout.provider !== 'nowpayments' || Number(body.price_amount) !== expected || body.price_currency !== 'usd') {
    deps.logger.info({ msg: 'billing', code: 'ipn_mismatch' });
    return c.json({ received: true });
  }
  try {
    const paymentId = String(body.payment_id);
    await deps.billing.addPrepaid(checkout.userId, paymentId, PREPAID_DAYS[checkout.period]);
    await deps.billing.firstSeen('nowpayments', `${paymentId}:finished`);
  } catch {
    deps.logger.error({ msg: 'billing', code: 'ipn_failed' });
    return c.json({ error: 'retry' }, HTTP.serverError);
  }
  return c.json({ received: true });
};
