import type { Hono } from 'hono';
import { Writable } from 'node:stream';
import { createApp, type AppDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import type { Authenticator } from '../src/auth.js';
import type { PlanStore, UsageStore, SafetyStore, UsageDelta } from '../src/db.js';
import type { Plan, SafetyCategory } from '@libertino/contracts';
import type { QuotaGate, QuotaResult } from '../src/quota.js';

export const fakeQuota = (result: QuotaResult = { ok: true, remainingToday: 24 }) => {
  const state = { consumed: 0, released: 0, remainingToday: result.ok ? result.remainingToday : 0 };
  const gate: QuotaGate & { state: typeof state } = {
    state,
    consume: async () => { state.consumed += 1; return result; },
    release: async () => { state.released += 1; state.remainingToday += 1; },
    remaining: async () => state.remainingToday,
  };
  return gate;
};

export const TEST_USER_ID = '11111111-1111-1111-1111-111111111111';
export const TEST_TOKEN = 'test-token';

export const fakeAuth = (): Authenticator => ({
  verify: async (token) => (token === TEST_TOKEN ? { userId: TEST_USER_ID } : null),
});

export const fakePlans = (plan: Plan = 'free'): PlanStore => ({ getPlan: async () => plan });

export const fakeUsage = () => {
  const records: { userId: string; day: string; delta: UsageDelta }[] = [];
  const store: UsageStore & { records: typeof records } = {
    records,
    record: async (userId, day, delta) => { records.push({ userId, day, delta }); },
  };
  return store;
};

export const fakeSafety = () => {
  const increments: (SafetyCategory | 'crisis_shown')[] = [];
  const store: SafetyStore & { increments: typeof increments } = {
    increments,
    increment: async (_day, category) => { increments.push(category); },
  };
  return store;
};

export const testConfig = loadConfig({
  DATABASE_URL: 'postgres://unused',
  REDIS_URL: 'redis://unused',
  SUPABASE_JWT_SECRET: 'test-secret-at-least-32-characters-long!!',
  DEEPINFRA_API_KEY: 'test-deepinfra-key',
  OPENROUTER_API_KEY: 'test-openrouter-key',
  FALLBACK_MODEL_FAST: 'openrouter/fast',
  FALLBACK_MODEL_SMART: 'openrouter/smart',
});

export const silentLogger = () => createLogger(new Writable({ write: (_chunk, _enc, done) => done() }));

export const makeDeps = (overrides: Partial<AppDeps> = {}): AppDeps => ({
  config: testConfig,
  logger: silentLogger(),
  now: () => new Date('2026-12-16T10:00:30Z'),
  auth: fakeAuth(),
  plans: fakePlans(),
  usage: fakeUsage(),
  safety: fakeSafety(),
  quota: fakeQuota(),
  ...overrides,
});

export const makeTestApp = (overrides: Partial<AppDeps> = {}): Hono => createApp(makeDeps(overrides));
