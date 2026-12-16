import postgres from 'postgres';
import type { Plan, SafetyCategory } from '@libertino/contracts';

export type PlanStore = { getPlan(userId: string): Promise<Plan> };

export type UsageDelta = { messages: number; inputTokens: number; outputTokens: number };
export type UsageStore = { record(userId: string, day: string, delta: UsageDelta): Promise<void> };

export type SafetyStore = { increment(day: string, category: SafetyCategory | 'crisis_shown'): Promise<void> };

export const createStores = (databaseUrl: string) => {
  const sql = postgres(databaseUrl, { max: 5, idle_timeout: 30, onnotice: () => {} });

  const plans: PlanStore = {
    async getPlan(userId) {
      const rows = await sql<{ plan: Plan }[]>`select plan from public.profiles where user_id = ${userId}`;
      return rows[0]?.plan === 'pro' ? 'pro' : 'free';
    },
  };

  const usage: UsageStore = {
    async record(userId, day, delta) {
      await sql`
        insert into public.usage_daily (user_id, day, messages, input_tokens, output_tokens)
        values (${userId}, ${day}, ${delta.messages}, ${delta.inputTokens}, ${delta.outputTokens})
        on conflict (user_id, day) do update set
          messages = usage_daily.messages + excluded.messages,
          input_tokens = usage_daily.input_tokens + excluded.input_tokens,
          output_tokens = usage_daily.output_tokens + excluded.output_tokens`;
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

  return { plans, usage, safety, close: () => sql.end({ timeout: 5 }) };
};
