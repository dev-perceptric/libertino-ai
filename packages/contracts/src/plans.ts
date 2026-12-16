import type { ModelTier } from './chat.js';

export type Plan = 'free' | 'pro';

export type PlanLimits = {
  messagesPerDay: number;
  maxContextTokens: number;
  maxOutputTokens: number;
  models: ModelTier[];
};

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: { messagesPerDay: 25, maxContextTokens: 8000, maxOutputTokens: 1500, models: ['fast'] },
  pro: { messagesPerDay: 500, maxContextTokens: 32000, maxOutputTokens: 4000, models: ['fast', 'smart'] },
};

export const BURST_LIMIT_PER_MINUTE = 10;
