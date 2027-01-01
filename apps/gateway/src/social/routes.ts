import type { Context, Handler } from 'hono';
import {
  EXTRA_ACCOUNT_DOLLARS, MAX_EXTRA_ACCOUNTS, MAX_POST_ACCOUNTS, MAX_POST_CAPTION, MAX_POST_FILES, MAX_POST_TITLE, NETWORK_IDS, SOCIAL_PLANS,
  type Network, type SocialInfo, type SocialPlanId, type SocialPlanResponse, type SocialPostAnswer, type SocialPosts,
} from '@libertino/contracts';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import type { AuthEnv } from '../auth.js';
import { lineFor, ProviderError, saveStripeSubscription, stripeCall, STRIPE_PRODUCTS, type StripeSubscription } from '../billing.js';
import { OrderProblem } from '../studio/studio.js';
import type { Social } from './social.js';

// The studio page's side of social posting: the plan, the connected accounts and the posts that are waiting.

const HTTP = { noContent: 204, unprocessable: 422, badGateway: 502, unavailable: 503 } as const;
const CENTS = 100;

const CLOSED: SocialInfo = { open: false, card: false, plan: null, postsUsed: 0, accounts: [], upcoming: [] };

export const createSocialRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => c.json(deps.social ? await deps.social.info(c.get('userId')) : CLOSED);

// Runs one of the actions below, and answers problems in words the page can show.
const act = async (c: Context<AuthEnv>, deps: AppDeps, work: (social: Social) => Promise<Response>): Promise<Response> => {
  if (!deps.social) return c.json({ error: 'social_closed' }, HTTP.unavailable);
  try {
    return await work(deps.social);
  } catch (error) {
    if (error instanceof OrderProblem) return c.json({ error: 'problem', message: error.message }, HTTP.unprocessable);
    throw error;
  }
};

// The calendar asks for the weeks it shows. No month needs more than six of them.
const DAY_MS = 86_400_000;
const MAX_CALENDAR_DAYS = 45;
const RangeSchema = z.object({ from: z.string().datetime(), to: z.string().datetime() }).transform((r) => ({ from: new Date(r.from), to: new Date(r.to) }))
  .refine(({ from, to }) => to > from && to.getTime() - from.getTime() <= MAX_CALENDAR_DAYS * DAY_MS);

export const createSocialPostsRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = RangeSchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  return act(c, deps, async (social) => c.json(await social.calendar(c.get('userId'), parsed.data.from, parsed.data.to) satisfies SocialPosts));
};

// Posting from our own app. The caption goes straight on to Post for Me.
const PostSchema = z.object({
  id: z.string().uuid(),
  caption: z.string().max(MAX_POST_CAPTION),
  accounts: z.array(z.string()).min(1).max(MAX_POST_ACCOUNTS),
  creations: z.array(z.string().uuid()).max(MAX_POST_FILES),
  title: z.string().trim().min(1).max(MAX_POST_TITLE).optional(),
  at: z.string().datetime().optional(),
});

export const createPostRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = PostSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  return act(c, deps, async (social) => c.json({ id: (await social.post(c.get('userId'), parsed.data)).id } satisfies SocialPostAnswer));
};

const ChangeSchema = PostSchema.pick({ caption: true }).extend({ at: z.string().datetime() });
export const createChangePostRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ChangeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  return act(c, deps, async (social) => { await social.change(c.get('userId'), c.req.param('id') ?? '', parsed.data); return c.body(null, HTTP.noContent); });
};

const ConnectSchema = z.object({
  network: z.enum(NETWORK_IDS as [Network, ...Network[]]),
  bluesky: z.object({ handle: z.string().trim().min(1).max(253), appPassword: z.string().trim().min(1).max(100) }).optional(),
});

export const createConnectAccountRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ConnectSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  return act(c, deps, async (social) => c.json({ url: await social.connect(c.get('userId'), parsed.data) }));
};

export const createDisconnectRoute = (deps: AppDeps): Handler<AuthEnv> => (c) =>
  act(c, deps, async (social) => { await social.disconnect(c.get('userId'), c.req.param('id') ?? ''); return c.body(null, HTTP.noContent); });

export const createCancelPostRoute = (deps: AppDeps): Handler<AuthEnv> => (c) =>
  act(c, deps, async (social) => { await social.cancel(c.get('userId'), c.req.param('id') ?? ''); return c.body(null, HTTP.noContent); });

// ---- The plan ----

const PlanSchema = z.object({
  plan: z.enum(Object.keys(SOCIAL_PLANS) as [SocialPlanId, ...SocialPlanId[]]), extra: z.number().int().min(0).max(MAX_EXTRA_ACCOUNTS),
}).refine((p) => p.plan === 'agency' || p.extra === 0);

type Line = { product: keyof typeof STRIPE_PRODUCTS; name: string; dollars: number; quantity: number };
const linesOf = (plan: SocialPlanId, extra: number): Line[] => [
  { product: plan, name: `Libertino ${SOCIAL_PLANS[plan].name}`, dollars: SOCIAL_PLANS[plan].dollars, quantity: 1 },
  ...(extra > 0 ? [{ product: 'extra' as const, name: 'Extra social account', dollars: EXTRA_ACCOUNT_DOLLARS, quantity: extra }] : []),
];
const priceOf = (at: string, line: Line): Record<string, string> => ({
  [`${at}[quantity]`]: String(line.quantity),
  [`${at}[price_data][currency]`]: 'usd',
  [`${at}[price_data][product]`]: STRIPE_PRODUCTS[line.product],
  [`${at}[price_data][unit_amount]`]: String(line.dollars * CENTS),
  [`${at}[price_data][recurring][interval]`]: 'month',
});

// Stripe says no when the product is already there, which is fine. If it's truly missing, the next call fails.
const makeProducts = (deps: AppDeps, lines: Line[]) =>
  Promise.all(lines.map((line) => stripeCall(deps, '/products', { id: STRIPE_PRODUCTS[line.product], name: line.name }).catch(() => null)));

// Changes the plan someone has now. Stripe charges or credits the difference for the rest of the month right away, and
// changes nothing if the card is turned down.
const changePlan = async (deps: AppDeps, id: string, lines: Line[]) => {
  const at = `/subscriptions/${encodeURIComponent(id)}`;
  const sub = (await stripeCall(deps, at)) as unknown as StripeSubscription;
  const base = lineFor(sub, 'agency') ?? lineFor(sub, 'creator');
  if (!base) throw new ProviderError('no plan line');
  const extra = lineFor(sub, 'extra');
  const form: Record<string, string> = { 'items[0][id]': base.id, ...priceOf('items[0]', lines[0]), proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' };
  if (extra) form['items[1][id]'] = extra.id;
  if (lines[1]) Object.assign(form, priceOf('items[1]', lines[1]));
  else if (extra) form['items[1][deleted]'] = 'true';
  const changed = (await stripeCall(deps, at, form)) as unknown as StripeSubscription;
  // Stripe tells us again in a moment; saving it now means the page already shows it.
  await saveStripeSubscription(deps, changed, deps.now(), false);
};

const BY_APPLE = 'You bought this plan in the iPhone app, so you can change it there or in your iPhone’s settings.';
const BY_CARD = 'You already have a plan that’s paid by card on our website, so you can change it there.';

// Starts a plan in the iPhone app. Nothing is paid yet: the app gives this id to Apple, and apple.ts takes the receipt.
const ApplePlanSchema = PlanSchema.innerType().pick({ plan: true });
export const createApplePlanRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ApplePlanSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  const userId = c.get('userId');
  return act(c, deps, async () => {
    if ((await deps.socialPlans.plan(userId))?.by === 'card') throw new OrderProblem(BY_CARD);
    return c.json({ id: await deps.billing.createCheckout(userId, 'apple', 'month') });
  });
};

export const createSocialPlanRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = PlanSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  if (!deps.social || !deps.config.billing.stripe) return c.json({ error: 'billing_unavailable' }, HTTP.unavailable);
  const userId = c.get('userId');
  const lines = linesOf(parsed.data.plan, parsed.data.extra);
  const current = await deps.socialPlans.plan(userId);
  if (current?.by === 'apple') return c.json({ error: 'problem', message: BY_APPLE }, HTTP.unprocessable);
  try {
    await makeProducts(deps, lines);
    if (current) {
      if (current.id !== parsed.data.plan || current.extra !== parsed.data.extra) await changePlan(deps, current.subscription, lines);
      return c.json({ url: null } satisfies SocialPlanResponse);
    }
    const checkoutId = await deps.billing.createCheckout(userId, 'stripe', 'month');
    const customer = await deps.billing.customerFor(userId);
    const { appUrl } = deps.config.billing;
    const session = await stripeCall(deps, '/checkout/sessions', {
      mode: 'subscription',
      ...Object.assign({}, ...lines.map((line, i) => priceOf(`line_items[${i}]`, line))),
      client_reference_id: checkoutId,
      'subscription_data[metadata][checkout_id]': checkoutId,
      success_url: `${appUrl}/studio/social?plan=1`,
      cancel_url: `${appUrl}/studio/social`,
      ...(customer ? { customer } : {}),
    }, checkoutId);
    return c.json({ url: String(session.url) } satisfies SocialPlanResponse);
  } catch (error) {
    if (!(error instanceof ProviderError) && !(error instanceof DOMException) && !(error instanceof TypeError)) throw error;
    deps.logger.error({ msg: 'billing', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP.badGateway);
  }
};
