import type { Context, Handler } from 'hono';
import { z } from 'zod';
import {
  BILLING_PERIODS,
  MAX_TEAM_SEATS,
  MIN_TEAM_SEATS,
  PAID_SCRIBE_PLANS,
  SCRIBE_PRICE_CENTS,
  SCRIBE_TRIAL_DAYS,
  type PaidScribePlan,
  type ScribeBilling,
  type TeamInfo,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import { periodEndOf, redirectOrFail, stripeCall, type StripeSubscription } from './billing.js';
import { teamInviteEmail } from './mail.js';
import type { ScribeEnv } from './scribe-visits.js';

// Scribe paid plans: Pro for one clinician, Team for a practice (priced per seat). Both are Stripe subscriptions.
// Stripe sees a checkout id and the plan, never a user id or email. The Stripe webhook in billing.ts hands any
// object marked product = "scribe" to handleScribeStripeEvent below.

const SCRIBE_PRODUCT = 'scribe';
const PRODUCT_NAMES: Record<PaidScribePlan, string> = { pro: 'Libertino Scribe Pro', team: 'Libertino Scribe Team (per seat)' };
const HTTP_FORBIDDEN = 403;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_UNAVAILABLE = 503;
const HTTP = { forbidden: HTTP_FORBIDDEN, conflict: HTTP_CONFLICT, unprocessable: HTTP_UNPROCESSABLE, unavailable: HTTP_UNAVAILABLE } as const;
// The longest an email address can be.
const MAX_EMAIL_LENGTH = 254;

const CheckoutSchema = z.object({
  plan: z.enum(PAID_SCRIBE_PLANS),
  period: z.enum(BILLING_PERIODS),
  seats: z.number().int().min(MIN_TEAM_SEATS).max(MAX_TEAM_SEATS).optional(),
});
const MemberSchema = z.object({ email: z.string().trim().toLowerCase().email().max(MAX_EMAIL_LENGTH) });

const readBody = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
};

const homeUrl = (deps: AppDeps) => `${deps.config.billing.siteUrl}/scribe`;

export const createScribeBillingRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const userId = c.get('scribeUserId');
  const [state, had] = await Promise.all([deps.scribeBilling.plan(userId, c.get('scribeEmail')), deps.scribeBilling.hadSubscription(userId)]);
  const info: ScribeBilling = { ...state, trialOpen: !had, card: Boolean(deps.config.billing.stripe) };
  return c.json(info);
};

export const createScribeCheckoutRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  if (!deps.config.billing.stripe) return c.json({ error: 'billing_unavailable' }, HTTP.unavailable);
  const parsed = CheckoutSchema.safeParse(await readBody(c));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const { plan, period } = parsed.data;
  const seats = plan === 'team' ? parsed.data.seats ?? MIN_TEAM_SEATS : 1;

  const userId = c.get('scribeUserId');
  const current = await deps.scribeBilling.plan(userId, c.get('scribeEmail'));
  // Someone who already pays changes plans in Stripe's billing page instead.
  if (current.role === 'owner') return c.json({ error: 'already_subscribed' }, HTTP.conflict);

  const trial = plan === 'pro' && !(await deps.scribeBilling.hadSubscription(userId));
  const checkoutId = await deps.scribeBilling.createCheckout({ userId, plan, period, seats });
  const customer = await deps.scribeBilling.customerFor(userId);
  return redirectOrFail(c, deps, async () => {
    const session = await stripeCall(deps, '/checkout/sessions', {
      mode: 'subscription',
      'line_items[0][quantity]': String(seats),
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(SCRIBE_PRICE_CENTS[plan][period]),
      'line_items[0][price_data][recurring][interval]': period,
      'line_items[0][price_data][product_data][name]': PRODUCT_NAMES[plan],
      client_reference_id: checkoutId,
      'metadata[product]': SCRIBE_PRODUCT,
      'metadata[checkout_id]': checkoutId,
      'subscription_data[metadata][product]': SCRIBE_PRODUCT,
      'subscription_data[metadata][checkout_id]': checkoutId,
      'subscription_data[metadata][plan]': plan,
      ...(trial ? { 'subscription_data[trial_period_days]': String(SCRIBE_TRIAL_DAYS) } : {}),
      allow_promotion_codes: 'true',
      success_url: `${homeUrl(deps)}?upgraded=${plan}`,
      cancel_url: `${homeUrl(deps)}/plans`,
      ...(customer ? { customer } : {}),
    }, checkoutId);
    return String(session.url);
  });
};

export const createScribePortalRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  if (!deps.config.billing.stripe) return c.json({ error: 'billing_unavailable' }, HTTP.unavailable);
  const customer = await deps.scribeBilling.customerFor(c.get('scribeUserId'));
  if (!customer) return c.json({ error: 'no_subscription' }, HTTP.conflict);
  return redirectOrFail(c, deps, async () => {
    const session = await stripeCall(deps, '/billing_portal/sessions', { customer, return_url: homeUrl(deps) });
    return String(session.url);
  });
};

// ---- Team seats ----

// The Team plan this account pays for, or null.
const ownTeam = async (deps: AppDeps, c: Context<ScribeEnv>) => {
  const state = await deps.scribeBilling.plan(c.get('scribeUserId'), c.get('scribeEmail'));
  return state.plan === 'team' && state.role === 'owner' ? { seats: state.seats ?? MIN_TEAM_SEATS } : null;
};

const teamInfo = async (deps: AppDeps, ownerId: string, seats: number): Promise<TeamInfo> => ({
  seats,
  members: await deps.scribeBilling.members(ownerId),
});

export const createTeamRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const team = await ownTeam(deps, c);
  if (!team) return c.json({ error: 'not_team_owner' }, HTTP.forbidden);
  return c.json(await teamInfo(deps, c.get('scribeUserId'), team.seats));
};

const sendInvite = async (deps: AppDeps, to: string, ownerName: string) => {
  try {
    await deps.scribeMailer.send(teamInviteEmail(to, ownerName, `${deps.config.billing.siteUrl}/scribe/signup`));
  } catch {
    deps.logger.error({ msg: 'team invite', code: 'email_failed' });
  }
};

export const createAddMemberRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const team = await ownTeam(deps, c);
  if (!team) return c.json({ error: 'not_team_owner' }, HTTP.forbidden);
  const parsed = MemberSchema.safeParse(await readBody(c));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const { email } = parsed.data;
  const ownerId = c.get('scribeUserId');
  if (email === c.get('scribeEmail').toLowerCase()) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);

  const members = await deps.scribeBilling.members(ownerId);
  const already = members.some((member) => member.email === email);
  // The owner takes one seat.
  if (!already && members.length >= team.seats - 1) return c.json({ error: 'no_seats' }, HTTP.conflict);
  if (!already) {
    await deps.scribeBilling.addMember(ownerId, email);
    void sendInvite(deps, email, c.get('scribeName'));
  }
  return c.json(await teamInfo(deps, ownerId, team.seats));
};

export const createRemoveMemberRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const team = await ownTeam(deps, c);
  if (!team) return c.json({ error: 'not_team_owner' }, HTTP.forbidden);
  const parsed = MemberSchema.safeParse(await readBody(c));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const ownerId = c.get('scribeUserId');
  await deps.scribeBilling.removeMember(ownerId, parsed.data.email);
  return c.json(await teamInfo(deps, ownerId, team.seats));
};

// ---- Stripe webhook (called from billing.ts) ----

export const isScribeObject = (object: Record<string, unknown>): boolean => {
  const metadata = object.metadata as { product?: unknown } | null | undefined;
  return metadata?.product === SCRIBE_PRODUCT;
};

const isPaidPlan = (value: unknown): value is PaidScribePlan => value === 'pro' || value === 'team';

const userForSubscription = async (deps: AppDeps, sub: StripeSubscription): Promise<string | null> => {
  const checkout = sub.metadata?.checkout_id ? await deps.scribeBilling.checkout(sub.metadata.checkout_id) : null;
  return checkout?.userId ?? deps.scribeBilling.userForCustomer(sub.customer);
};

const saveSubscription = async (deps: AppDeps, sub: StripeSubscription, eventAt: Date, deleted: boolean) => {
  const userId = await userForSubscription(deps, sub);
  const plan = sub.metadata?.plan;
  if (!userId || !isPaidPlan(plan)) {
    deps.logger.info({ msg: 'scribe billing', code: 'unknown_customer' });
    return;
  }
  await deps.scribeBilling.saveSubscription({
    externalId: sub.id,
    userId,
    plan,
    seats: Math.max(1, sub.items?.data?.[0]?.quantity ?? 1),
    status: deleted ? 'canceled' : sub.status,
    periodEnd: periodEndOf(sub),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end) && !deleted,
    eventAt,
  });
};

const onCheckoutCompleted = async (deps: AppDeps, session: Record<string, unknown>, eventAt: Date) => {
  const checkout = await deps.scribeBilling.checkout(String(session.client_reference_id ?? ''));
  if (!checkout || typeof session.customer !== 'string') return;
  await deps.scribeBilling.saveCustomer(checkout.userId, session.customer);
  if (typeof session.subscription !== 'string') return;
  // Turn the plan on now instead of waiting for the subscription's own event.
  const sub = (await stripeCall(deps, `/subscriptions/${encodeURIComponent(session.subscription)}`)) as unknown as StripeSubscription;
  await saveSubscription(deps, sub, eventAt, false);
};

type ScribeHandler = (deps: AppDeps, object: Record<string, unknown>, eventAt: Date) => Promise<void>;
const asSubscription = (object: Record<string, unknown>) => object as unknown as StripeSubscription;

const HANDLERS: Record<string, ScribeHandler> = {
  'checkout.session.completed': onCheckoutCompleted,
  'customer.subscription.created': (deps, object, eventAt) => saveSubscription(deps, asSubscription(object), eventAt, false),
  'customer.subscription.updated': (deps, object, eventAt) => saveSubscription(deps, asSubscription(object), eventAt, false),
  'customer.subscription.deleted': (deps, object, eventAt) => saveSubscription(deps, asSubscription(object), eventAt, true),
};

export const handleScribeStripeEvent = async (deps: AppDeps, type: string, object: Record<string, unknown>, eventAt: Date) => {
  const handler = HANDLERS[type];
  if (handler) await handler(deps, object, eventAt);
};
