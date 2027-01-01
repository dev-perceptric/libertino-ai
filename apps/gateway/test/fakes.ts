import type { Hono } from 'hono';
import { Writable } from 'node:stream';
import { createApp, type AppDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import type { Authenticator } from '../src/auth.js';
import type { PlanStore, UsageStore, SafetyStore, UsageDelta } from '../src/db.js';
import type { ModelTier, Plan, SafetyCategory } from '@libertino/contracts';
import type { QuotaGate, QuotaResult } from '../src/quota.js';
import type { StudioStore } from '../src/studio/store.js';
import { GuardUnavailableError, type Guard, type GuardVerdict } from '../src/guard.js';
import { ProviderFailedError, textOf, type ModelRouter, type ProviderMessage, type RouterChunk, type RouterRequest } from '../src/router.js';

const ALLOW: GuardVerdict = { action: 'allow', categories: [] };

// inputVerdict answers the first check; outputVerdicts answer later checks in order, then allow.
export const fakeGuard = (opts: { inputVerdict?: GuardVerdict | 'unavailable'; outputVerdicts?: (GuardVerdict | 'unavailable')[] } = {}) => {
  const checks: { roles: string[]; lastContent: string; last: ProviderMessage['content'] | undefined }[] = [];
  const outputs = [...(opts.outputVerdicts ?? [])];
  const guard: Guard & { checks: typeof checks } = {
    checks,
    async check(conversation) {
      const last = conversation.at(-1)?.content;
      checks.push({ roles: conversation.map((m) => m.role), lastContent: last === undefined ? '' : textOf(last), last });
      if (checks.length === 1) {
        if (opts.inputVerdict === 'unavailable') throw new GuardUnavailableError();
        return opts.inputVerdict ?? ALLOW;
      }
      const next = outputs.shift() ?? ALLOW;
      if (next === 'unavailable') throw new GuardUnavailableError();
      return next;
    },
  };
  return guard;
};

export type RouterScript = {
  texts?: string[];
  // What particular models answer, in place of `texts`.
  byModel?: Partial<Record<ModelTier, string[]>>;
  usage?: { inputTokens: number; outputTokens: number };
  failBeforeFirstToken?: boolean;
  failAfterTexts?: boolean;
  waitForAbortAfterTexts?: boolean;
};

export const fakeRouter = (script: RouterScript = {}) => {
  const state: { calls: number; lastReq?: RouterRequest } = { calls: 0 };
  const router: ModelRouter & { state: typeof state; readonly lastReq: RouterRequest; readonly calls: number } = {
    state,
    get lastReq() { return state.lastReq!; },
    get calls() { return state.calls; },
    async *stream(request): AsyncGenerator<RouterChunk> {
      state.calls += 1;
      state.lastReq = request;
      if (script.failBeforeFirstToken) throw new ProviderFailedError(false);
      for (const text of script.byModel?.[request.model] ?? script.texts ?? []) {
        if (request.signal.aborted) throw request.signal.reason;
        yield { type: 'text', text };
        await new Promise((r) => setImmediate(r));
      }
      if (script.failAfterTexts) throw new ProviderFailedError(true);
      if (script.waitForAbortAfterTexts) {
        await new Promise<void>((_resolve, reject) => {
          if (request.signal.aborted) return reject(request.signal.reason);
          request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
        });
      }
      if (request.signal.aborted) throw request.signal.reason;
      yield { type: 'usage', ...(script.usage ?? { inputTokens: 5, outputTokens: 7 }) };
    },
  };
  return router;
};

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
  CHAT_OPEN: '1',
  DATABASE_URL: 'postgres://unused',
  REDIS_URL: 'redis://unused',
  CLERK_ISSUER: 'https://clerk.test',
  DEEPINFRA_API_KEY: 'test-deepinfra-key',
  OPENROUTER_API_KEY: 'test-openrouter-key',
  FALLBACK_MODEL_FAST: 'openrouter/fast',
  FALLBACK_MODEL_SMART: 'openrouter/smart',
});

export const silentLogger = () => createLogger(new Writable({ write: (_chunk, _enc, done) => done() }));

// Nobody has credits. Tests that need them use the real store on a test database.
export const fakeCredits = (): StudioStore => ({
  balance: async () => 0,
  hasPaid: async () => false,
  createCheckout: async () => '00000000-0000-0000-0000-000000000000',
  checkout: async () => null,
  purchase: async () => false,
  applePurchase: async () => false,
  appleCredits: async () => null,
  reverse: async () => {},
  lines: async () => [],
  used: async () => [],
  start: async () => ({ ok: false, reason: 'not_enough', credits: 0 }),
  charge: async () => ({ ok: false, credits: 0 }),
  giveBack: async () => {},
  setJob: async () => {},
  finish: async () => {},
  fail: async () => {},
  get: async () => null,
  list: async () => [],
  working: async () => [],
  remove: async () => null,
  removeOld: async () => [],
});

export const makeDeps = (overrides: Partial<AppDeps> = {}): AppDeps => ({
  config: testConfig,
  logger: silentLogger(),
  now: () => new Date('2026-12-16T10:00:30Z'),
  auth: fakeAuth(),
  plans: fakePlans(),
  usage: fakeUsage(),
  safety: fakeSafety(),
  quota: fakeQuota(),
  imageQuota: fakeQuota({ ok: true, remainingToday: 14 }),
  images: { generate: async () => 'data:image/png;base64,AAAA' },
  guard: fakeGuard(),
  router: fakeRouter(),
  transcriber: { transcribe: async () => '' },
  voiceLimit: { take: async () => true },
  checkQuota: fakeQuota(),
  sealed: null,
  billing: {
    createCheckout: async () => '00000000-0000-0000-0000-000000000000',
    checkout: async () => null,
    customerFor: async () => null,
    userForCustomer: async () => null,
    saveCustomer: async () => {},
    firstSeen: async () => true,
    saveSubscription: async () => {},
    saveApplePlan: async () => {},
    addPrepaid: async () => new Date(0),
    status: async () => ({ plan: 'free' }),
  },
  billingFetch: async () => { throw new Error('no payment calls in this test'); },
  credits: fakeCredits(),
  apple: { read: async () => null, renews: async () => null },
  accounts: { working: async () => false, cardPlans: async () => [], remove: async () => [] },
  connectAuth: { verify: async () => null },
  studio: null,
  media: null,
  socialPlans: { plan: async () => null },
  social: null,
  ...overrides,
});

export const makeTestApp = (overrides: Partial<AppDeps> = {}): Hono => createApp(makeDeps(overrides));

// ---- fetch fakes for router and guard tests ----

export type RecordedCall = { url: string; headers: Record<string, string>; body: any; signal: AbortSignal | undefined };
type Responder = (signal: AbortSignal | undefined) => Response | Promise<Response>;

export const fakeFetch = (responses: Responder[]) => {
  const calls: RecordedCall[] = [];
  let next = 0;
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
    calls.push({ url: String(input), headers, body: init.body ? JSON.parse(String(init.body)) : undefined, signal: init.signal ?? undefined });
    const responder = responses[next++];
    if (!responder) throw new Error('fakeFetch: no response scripted');
    return responder(init.signal ?? undefined);
  }) as typeof globalThis.fetch;
  return { fetch, calls };
};

const encoder = new TextEncoder();
const chunkLine = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

export const sse = (texts: string[], usage?: { prompt_tokens: number; completion_tokens: number }): Responder => () => {
  const parts = texts.map((t) => chunkLine({ choices: [{ index: 0, delta: { content: t } }] }));
  if (usage) parts.push(chunkLine({ choices: [], usage }));
  parts.push('data: [DONE]\n\n');
  return new Response(new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(encoder.encode(p));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
};

// Sends the texts, then the connection drops on the next read.
export const sseThenBreak = (texts: string[]): Responder => () => {
  const parts = texts.map((t) => encoder.encode(chunkLine({ choices: [{ index: 0, delta: { content: t } }] })));
  return new Response(new ReadableStream({
    pull(controller) {
      const next = parts.shift();
      if (next) controller.enqueue(next);
      else controller.error(new Error('connection reset'));
    },
  }), { status: 200 });
};

export const status = (code: number): Responder => () => new Response('{"error":"x"}', { status: code });

export const json = (data: unknown): Responder => () =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });

export const guardReply = (text: string): Responder => json({ choices: [{ index: 0, message: { role: 'assistant', content: text } }] });

export const hang = (): Responder => (signal) => new Promise<Response>((_resolve, reject) => {
  signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')));
});

export const collect = async <T>(iterable: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
};

export const req = (model: ModelTier, signal: AbortSignal = new AbortController().signal) => ({
  model,
  messages: [{ role: 'user' as const, content: 'hi' }],
  maxTokens: 1500,
  signal,
});
