import postgres from 'postgres';
import { createAccountStore } from './account.js';
import { createSocialStore } from './social/store.js';
import { createStudioStore } from './studio/store.js';
import type { BillingPeriod, BillingStatus, Plan, SafetyCategory, SocialPlanId } from '@libertino/contracts';

export type PlanStore = { getPlan(userId: string): Promise<Plan> };

export type UsageDelta = { messages: number; inputTokens: number; outputTokens: number; images?: number };
export type UsageStore = { record(userId: string, day: string, delta: UsageDelta): Promise<void> };

export type SafetyStore = { increment(day: string, category: SafetyCategory | 'crisis_shown'): Promise<void> };

export type PaymentProvider = 'stripe' | 'nowpayments' | 'apple';

export type SubscriptionUpdate = {
  provider: PaymentProvider;
  externalId: string;
  userId: string;
  status: string;
  periodEnd: Date;
  cancelAtPeriodEnd: boolean;
  eventAt: Date;
  // Pro is the chat's plan. The others add social posting.
  product: 'pro' | SocialPlanId;
  extraAccounts: number;
};

export type ApplePlanUpdate = {
  // Apple's id for the subscription, the same through every renewal and change of plan.
  id: string;
  userId: string;
  product: SocialPlanId;
  // When this stretch was paid for, or refunded.
  at: Date;
  periodEnd: Date;
  refunded: boolean;
  // Null when Apple didn't say.
  renews: boolean | null;
};

export type BillingStore = {
  createCheckout(userId: string, provider: PaymentProvider, period: BillingPeriod): Promise<string>;
  checkout(id: string): Promise<{ userId: string; provider: PaymentProvider; period: BillingPeriod } | null>;
  customerFor(userId: string): Promise<string | null>;
  userForCustomer(customerId: string): Promise<string | null>;
  saveCustomer(userId: string, customerId: string): Promise<void>;
  // True the first time an event id is seen, false for a resent event.
  firstSeen(provider: PaymentProvider, eventId: string): Promise<boolean>;
  saveSubscription(update: SubscriptionUpdate): Promise<void>;
  // Old news never overwrites newer news. Only with `mayAdd` can it add a plan that isn't there yet.
  saveApplePlan(update: ApplePlanUpdate, mayAdd: boolean): Promise<void>;
  // Adds days of Pro after any Pro already paid in crypto. Returns the new end. A resent payment adds nothing.
  addPrepaid(userId: string, paymentId: string, days: number): Promise<Date>;
  status(userId: string): Promise<BillingStatus>;
};

// Subscription states that still give Pro until the period ends. Stripe keeps retrying a past_due card.
const PRO_STATUSES = ['active', 'trialing', 'past_due', 'paid'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const createStores = (databaseUrl: string) => {
  const sql = postgres(databaseUrl, { max: 5, idle_timeout: 30, onnotice: () => {} });

  const plans: PlanStore = {
    async getPlan(userId) {
      const rows = await sql<{ pro: boolean }[]>`
        select exists (select 1 from public.profiles where user_id = ${userId} and plan = 'pro')
            or exists (select 1 from public.subscriptions
                       where user_id = ${userId} and product = 'pro' and status = any(${PRO_STATUSES}) and current_period_end > now()) as pro`;
      const plan: Plan = rows[0]?.pro ? 'pro' : 'free';
      return plan;
    },
  };

  const usage: UsageStore = {
    async record(userId, day, delta) {
      await sql`
        insert into public.usage_daily (user_id, day, messages, input_tokens, output_tokens, images)
        values (${userId}, ${day}, ${delta.messages}, ${delta.inputTokens}, ${delta.outputTokens}, ${delta.images ?? 0})
        on conflict (user_id, day) do update set
          messages = usage_daily.messages + excluded.messages,
          input_tokens = usage_daily.input_tokens + excluded.input_tokens,
          output_tokens = usage_daily.output_tokens + excluded.output_tokens,
          images = usage_daily.images + excluded.images`;
    },
  };

  const safety: SafetyStore = {
    async increment(day, category) {
      await sql`
        insert into public.safety_counters (day, category, count)
        values (${day}, ${category}, 1)
        on conflict (day, category) do update set count = safety_counters.count + 1`;
    },
  };

  const billing: BillingStore = {
    async createCheckout(userId, provider, period) {
      const rows = await sql<{ id: string }[]>`
        insert into public.checkouts (user_id, provider, period) values (${userId}, ${provider}, ${period}) returning id`;
      return rows[0].id;
    },
    async checkout(id) {
      if (!UUID.test(id)) return null;
      const rows = await sql<{ user_id: string; provider: PaymentProvider; period: BillingPeriod }[]>`
        select user_id, provider, period from public.checkouts where id = ${id}`;
      const row = rows[0];
      return row ? { userId: row.user_id, provider: row.provider, period: row.period } : null;
    },
    async customerFor(userId) {
      const rows = await sql<{ customer_id: string }[]>`select customer_id from public.stripe_customers where user_id = ${userId}`;
      return rows[0]?.customer_id ?? null;
    },
    async userForCustomer(customerId) {
      const rows = await sql<{ user_id: string }[]>`select user_id from public.stripe_customers where customer_id = ${customerId}`;
      return rows[0]?.user_id ?? null;
    },
    async saveCustomer(userId, customerId) {
      await sql`
        insert into public.stripe_customers (user_id, customer_id) values (${userId}, ${customerId})
        on conflict (user_id) do update set customer_id = excluded.customer_id`;
    },
    async firstSeen(provider, eventId) {
      const rows = await sql`
        insert into public.billing_events (provider, event_id) values (${provider}, ${eventId})
        on conflict do nothing returning event_id`;
      return rows.length === 1;
    },
    async saveSubscription(u) {
      await sql`
        insert into public.subscriptions (provider, external_id, user_id, status, current_period_end, cancel_at_period_end, event_at, product, extra_accounts)
        values (${u.provider}, ${u.externalId}, ${u.userId}, ${u.status}, ${u.periodEnd}, ${u.cancelAtPeriodEnd}, ${u.eventAt}, ${u.product}, ${u.extraAccounts})
        on conflict (provider, external_id) do update set
          status = excluded.status,
          current_period_end = excluded.current_period_end,
          cancel_at_period_end = excluded.cancel_at_period_end,
          event_at = excluded.event_at,
          product = excluded.product,
          extra_accounts = excluded.extra_accounts
        where subscriptions.event_at <= excluded.event_at`;
    },
    async saveApplePlan(u, mayAdd) {
      const status = u.refunded ? 'canceled' : 'active';
      if (mayAdd) {
        const added = await sql`
          insert into public.subscriptions (provider, external_id, user_id, status, current_period_end, cancel_at_period_end, event_at, product)
          values ('apple', ${u.id}, ${u.userId}, ${status}, ${u.periodEnd}, ${u.renews === false}, ${u.at}, ${u.product})
          on conflict do nothing returning 1`;
        if (added.length > 0) return;
      }
      const ends = u.renews === null ? null : !u.renews;
      // A refund for an earlier month leaves the month that is running alone.
      await sql`
        update public.subscriptions set
          user_id = ${u.userId}, status = ${status}, current_period_end = ${u.periodEnd}, event_at = ${u.at}, product = ${u.product},
          cancel_at_period_end = coalesce(${ends}::boolean, cancel_at_period_end and event_at = ${u.at})
        where provider = 'apple' and external_id = ${u.id} and event_at <= ${u.at} and (not ${u.refunded}::boolean or current_period_end <= ${u.periodEnd})`;
    },
    async addPrepaid(userId, paymentId, days) {
      await sql`
        insert into public.subscriptions (provider, external_id, user_id, status, current_period_end, event_at)
        select 'nowpayments', ${paymentId}, ${userId}, 'paid',
          greatest(now(), coalesce(max(current_period_end), now())) + make_interval(days => ${days}::int),
          now()
        from public.subscriptions
        where user_id = ${userId} and provider = 'nowpayments' and status = 'paid'
        on conflict (provider, external_id) do nothing`;
      const rows = await sql<{ current_period_end: Date }[]>`
        select current_period_end from public.subscriptions where provider = 'nowpayments' and external_id = ${paymentId}`;
      return rows[0].current_period_end;
    },
    async status(userId) {
      const subs = await sql<{ provider: Exclude<PaymentProvider, 'apple'>; current_period_end: Date; cancel_at_period_end: boolean }[]>`
        select provider, current_period_end, cancel_at_period_end from public.subscriptions
        where user_id = ${userId} and product = 'pro' and status = any(${PRO_STATUSES}) and current_period_end > now()
        order by current_period_end desc limit 1`;
      const sub = subs[0];
      if (sub) {
        return {
          plan: 'pro',
          source: sub.provider,
          periodEnd: sub.current_period_end.toISOString(),
          renews: sub.provider === 'stripe' && !sub.cancel_at_period_end,
        };
      }
      const manual = await sql`select 1 from public.profiles where user_id = ${userId} and plan = 'pro'`;
      return manual.length > 0 ? { plan: 'pro', source: 'manual', renews: false } : { plan: 'free' };
    },
  };

  return { plans, usage, safety, billing, studio: createStudioStore(sql), social: createSocialStore(sql), accounts: createAccountStore(sql), close: () => sql.end({ timeout: 5 }) };
};
