import postgres from 'postgres';
import type { BillingPeriod, BillingStatus, Plan, SafetyCategory } from '@libertino/contracts';

export type PlanStore = { getPlan(userId: string): Promise<Plan> };

export type UsageDelta = { messages: number; inputTokens: number; outputTokens: number; images?: number };
export type UsageStore = { record(userId: string, day: string, delta: UsageDelta): Promise<void> };

export type SafetyStore = { increment(day: string, category: SafetyCategory | 'crisis_shown'): Promise<void> };

export type PaymentProvider = 'stripe' | 'nowpayments';

// Scribe notes written per account per calendar month (UTC), as "2026-12".
export type NoteCountStore = {
  count(userId: string, month: string): Promise<number>;
  add(userId: string, month: string): Promise<number>;
};

export type SubscriptionUpdate = {
  provider: PaymentProvider;
  externalId: string;
  userId: string;
  status: string;
  periodEnd: Date;
  cancelAtPeriodEnd: boolean;
  eventAt: Date;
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
                       where user_id = ${userId} and status = any(${PRO_STATUSES}) and current_period_end > now()) as pro`;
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
        insert into public.subscriptions (provider, external_id, user_id, status, current_period_end, cancel_at_period_end, event_at)
        values (${u.provider}, ${u.externalId}, ${u.userId}, ${u.status}, ${u.periodEnd}, ${u.cancelAtPeriodEnd}, ${u.eventAt})
        on conflict (provider, external_id) do update set
          status = excluded.status,
          current_period_end = excluded.current_period_end,
          cancel_at_period_end = excluded.cancel_at_period_end,
          event_at = excluded.event_at
        where subscriptions.event_at <= excluded.event_at`;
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
      const subs = await sql<{ provider: PaymentProvider; current_period_end: Date; cancel_at_period_end: boolean }[]>`
        select provider, current_period_end, cancel_at_period_end from public.subscriptions
        where user_id = ${userId} and status = any(${PRO_STATUSES}) and current_period_end > now()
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

  const noteCounts: NoteCountStore = {
    async count(userId, month) {
      const rows = await sql<{ notes: number }[]>`
        select notes from scribe.note_counts where user_id = ${userId} and month = ${month}`;
      return rows[0]?.notes ?? 0;
    },
    async add(userId, month) {
      const rows = await sql<{ notes: number }[]>`
        insert into scribe.note_counts (user_id, month, notes) values (${userId}, ${month}, 1)
        on conflict (user_id, month) do update set notes = note_counts.notes + 1
        returning notes`;
      return rows[0]?.notes ?? 0;
    },
  };

  return { plans, usage, safety, billing, noteCounts, close: () => sql.end({ timeout: 5 }) };
};
