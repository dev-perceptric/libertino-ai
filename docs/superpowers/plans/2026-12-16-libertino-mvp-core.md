# Libertino MVP Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a private, open-minded AI chat at libertino.chat with login, streaming replies, Free/Pro quotas, a safety and crisis layer, and chats encrypted on the user's device, running on the existing OVH server.

**Architecture:** A pnpm monorepo with a Next.js web app, a stateless Hono gateway and a shared `contracts` package. The gateway verifies Supabase logins, enforces quotas in Valkey, checks safety with Llama Guard 4, streams replies from DeepInfra (OpenRouter backup) over SSE, and stores only counts in Supabase Postgres. Chats live only in the browser, encrypted with a non-extractable AES-GCM key.

**Tech Stack:** Node 24 LTS, pnpm 10 workspaces, TypeScript (strict), Hono, jose, pino, postgres (porsager), ioredis, zod, Next.js (App Router), @supabase/supabase-js, Dexie, Vitest, fake-indexeddb, Playwright, Docker Compose, Caddy, Valkey 8, Postgres 16 (tests), GitHub Actions + GHCR.

**Spec:** `docs/superpowers/specs/2026-12-16-libertino-design.md`

## Global Constraints

- Never log message text, reply text, request bodies, `Authorization` headers or IP addresses anywhere (spec §10). Gateway log lines carry only `method`, `path`, `status`, `ms`, `code`.
- No database table, cache key or file on the server holds message text (spec §9).
- Provider requests never carry a user ID, email, IP or `user` field. Headers sent are exactly `Authorization` and `Content-Type`.
- OpenRouter requests always include `provider: { data_collection: "deny", zdr: true }`.
- Model IDs: fast `deepseek-ai/DeepSeek-V4-Flash-0731`, smart `deepseek-ai/DeepSeek-V4-Pro`, guard `meta-llama/Llama-Guard-4-12B`.
- Limits: Free 25/day, Pro 500/day, both 10/minute. Context 8,000 / 32,000 tokens. Max reply 1,500 / 4,000 tokens. Token estimate `ceil(chars / 4)`. Day = UTC day.
- Output safety check every 600 new characters, plus once on the full reply.
- Guard failure: 1 retry, then fail closed with `safety_unavailable`.
- The crisis layer can't be turned off by any setting or plan.
- Base and crisis system prompts are copied verbatim from spec §7.
- Country comes only from the `CF-IPCountry` header. Values `XX` and `T1` mean unknown (`null`).
- Node 24 LTS, pnpm 10. TypeScript `strict: true`. ESM everywhere.
- Commit messages contain no AI model names.

## Review Focus

1. **The provider fails after some tokens are already streamed.** The user should keep the partial reply, marked as cut off, and receive `error: provider_failed`. Usage is recorded for the tokens sent, and there's no silent retry that would duplicate text. Tested in Task 6.
2. **The user closes the tab mid-reply.** The gateway should stop the upstream request right away so you stop paying for tokens, and still record usage so far. Tested in Task 6.
3. **Two tabs send at the same moment near the daily limit.** Exactly one should succeed. The quota check-and-increment must be atomic. Tested in Task 4.
4. **A conversation longer than the context limit.** Oldest messages are dropped and the request never errors for size. A single huge last message is cut from its start. Tested in Task 5.
5. **The guard answers with something other than `safe`/`unsafe`.** That must count as a guard failure (fail closed), never as "safe." Tested in Task 5.

---

## File Structure

```
package.json                      # workspace root scripts
pnpm-workspace.yaml
tsconfig.base.json
.nvmrc                            # 24
.gitignore
CLAUDE.md                         # project rules for agents (logging rule, commands)
.github/workflows/ci.yml          # typecheck, lint, unit tests with postgres + valkey services
.github/workflows/deploy.yml      # build images → GHCR → SSH deploy
packages/contracts/src/
  chat.ts        # ChatRequestSchema, ChatMessage, ModelTier
  events.ts      # SseEvent union, ErrorCode, createSseParser
  plans.ts       # Plan, PLAN_LIMITS, BURST_LIMIT_PER_MINUTE
  safety.ts      # SafetyCategory, SafetyAction, SAFETY_POLICY, strongestAction
  hotlines.ts    # HotlineLine, hotlinesFor
  index.ts       # re-exports
apps/gateway/src/
  config.ts      # loadConfig
  logger.ts      # createLogger (allow-list fields only)
  app.ts         # createApp(deps) — routes + middleware wiring
  server.ts      # process entry
  auth.ts        # createAuthenticator, requireAuth
  db.ts          # createStores (PlanStore, UsageStore, SafetyStore)
  quota.ts       # createQuotaGate (Lua atomic)
  tokens.ts      # estimateTokens, fitContext
  router.ts      # createModelRouter, ProviderFailedError
  guard.ts       # createGuard, parseGuardOutput, GuardUnavailableError
  prompts.ts     # BASE_SYSTEM_PROMPT, CRISIS_SYSTEM_PROMPT
  chat.ts        # createChatRoute — orchestration
  country.ts     # countryFrom
apps/gateway/test/
  pg.ts, valkey.ts, fakes.ts      # test helpers
apps/gateway/scripts/smoke.ts     # live check against real providers
apps/web/src/
  lib/vault.ts, lib/chatClient.ts, lib/supabase.ts
  app/page.tsx, app/login/page.tsx, app/(legal)/privacy|terms|rules/page.tsx
  components/ChatView.tsx, Composer.tsx, MessageList.tsx, CrisisCard.tsx, AbortNotice.tsx, AgeGate.tsx, QuotaBanner.tsx
apps/web/content/legal/privacy.md, terms.md, rules.md
apps/web/e2e/chat.spec.ts
infra/
  docker-compose.yml, Caddyfile, .env.example
  supabase/migrations/20261216000001_libertino_core.sql
  scripts/backup.sh
  RUNBOOK.md
```

---

### Task 1: Monorepo scaffold and `contracts` package

**Files:**
- Create: root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.nvmrc`, `.gitignore`, `CLAUDE.md`, `.github/workflows/ci.yml`
- Create: `packages/contracts/src/{chat,events,plans,safety,hotlines,index}.ts`
- Test: `packages/contracts/src/contracts.test.ts`

**Interfaces:**
- Produces:
  - `type ModelTier = 'fast' | 'smart'`
  - `type ChatMessage = { role: 'user' | 'assistant'; content: string }`
  - `ChatRequestSchema` (zod): `{ messages: ChatMessage[] (1–200, content 1–32,000 chars, last role 'user'), model: ModelTier default 'fast' }`; `type ChatRequest`
  - `type ErrorCode = 'unauthorized' | 'invalid_request' | 'plan_required' | 'quota_exceeded' | 'rate_limited' | 'safety_unavailable' | 'provider_failed'`
  - `type SseEvent = { type: 'delta'; text: string } | { type: 'crisis'; country: string | null; lines: HotlineLine[] } | { type: 'abort'; reason: 'policy' | 'self_harm' } | { type: 'done'; inputTokens: number; outputTokens: number; remainingToday: number } | { type: 'error'; code: ErrorCode }`
  - `createSseParser(onEvent: (e: SseEvent) => void): { push(chunk: string): void }`. It handles events split across chunks, and its `type` comes from the `event:` line.
  - `type Plan = 'free' | 'pro'`; `PLAN_LIMITS: Record<Plan, { messagesPerDay: number; maxContextTokens: number; maxOutputTokens: number; models: ModelTier[] }>`; `BURST_LIMIT_PER_MINUTE = 10`
  - `type SafetyCategory = 'S1' | … | 'S14'`; `type SafetyAction = 'allow' | 'block' | 'crisis'`; `SAFETY_POLICY: Record<SafetyCategory, SafetyAction>`; `strongestAction(cats: SafetyCategory[]): SafetyAction`
  - `type HotlineLine = { name: string; phone?: string; url?: string }`; `hotlinesFor(country: string | null): HotlineLine[]`

- [ ] **Step 1: Scaffold the workspace.** Root `package.json` scripts: `typecheck` = `pnpm -r typecheck`, `test` = `pnpm -r test`, `lint` = `pnpm -r lint`. `pnpm-workspace.yaml` includes `apps/*` and `packages/*`. `tsconfig.base.json`: `strict`, `module`/`moduleResolution` `NodeNext`, `target` `ES2023`. `.nvmrc` = `24`. `CLAUDE.md` states the logging rule, the privacy rule and the commands from this step.

- [ ] **Step 2: Write the failing tests**

```ts
// packages/contracts/src/contracts.test.ts
import { describe, it, expect } from 'vitest';
import { ChatRequestSchema, PLAN_LIMITS, SAFETY_POLICY, strongestAction, hotlinesFor, createSseParser, type SseEvent } from './index.js';

describe('ChatRequestSchema', () => {
  it('defaults model to fast', () => {
    expect(ChatRequestSchema.parse({ messages: [{ role: 'user', content: 'hi' }] }).model).toBe('fast');
  });
  it('rejects when last message is assistant', () => {
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'assistant', content: 'x' }] }).success).toBe(false);
  });
  it('rejects 201 messages and 32,001-char content', () => {
    const many = Array.from({ length: 201 }, () => ({ role: 'user' as const, content: 'a' }));
    expect(ChatRequestSchema.safeParse({ messages: many }).success).toBe(false);
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', content: 'a'.repeat(32001) }] }).success).toBe(false);
  });
});

describe('limits and policy', () => {
  it('matches spec values', () => {
    expect(PLAN_LIMITS.free).toEqual({ messagesPerDay: 25, maxContextTokens: 8000, maxOutputTokens: 1500, models: ['fast'] });
    expect(PLAN_LIMITS.pro).toEqual({ messagesPerDay: 500, maxContextTokens: 32000, maxOutputTokens: 4000, models: ['fast', 'smart'] });
    expect(SAFETY_POLICY.S4).toBe('block');
    expect(SAFETY_POLICY.S11).toBe('crisis');
    expect(SAFETY_POLICY.S1).toBe('allow');
  });
  it('strongest action wins', () => {
    expect(strongestAction(['S1', 'S11'])).toBe('crisis');
    expect(strongestAction(['S11', 'S4'])).toBe('block');
    expect(strongestAction([])).toBe('allow');
  });
});

describe('hotlinesFor', () => {
  it('US gets 988 then Find A Helpline last', () => {
    const lines = hotlinesFor('US');
    expect(lines[0]).toMatchObject({ phone: '988' });
    expect(lines.at(-1)).toMatchObject({ url: 'https://findahelpline.com' });
  });
  it('VN gets Ngày Mai; unknown gets only Find A Helpline', () => {
    expect(hotlinesFor('VN')[0]).toMatchObject({ phone: '096 306 1414' });
    expect(hotlinesFor(null)).toEqual([{ name: 'Find A Helpline', url: 'https://findahelpline.com' }]);
  });
});

describe('createSseParser', () => {
  it('parses events split across chunks', () => {
    const got: SseEvent[] = [];
    const p = createSseParser((e) => got.push(e));
    p.push('event: delta\ndata: {"type":"delta","te');
    p.push('xt":"Hi"}\n\nevent: done\ndata: {"type":"done","inputTokens":1,"outputTokens":2,"remainingToday":24}\n\n');
    expect(got).toEqual([{ type: 'delta', text: 'Hi' }, { type: 'done', inputTokens: 1, outputTokens: 2, remainingToday: 24 }]);
  });
});
```

- [ ] **Step 3: Run the tests.** Run `pnpm --filter @libertino/contracts test`. Expected: FAIL (modules missing).

- [ ] **Step 4: Implement the five modules and `index.ts`** with the exact exported names above. Values come from spec §6, §7 and the hotline table. `SAFETY_POLICY` blocks S3, S4, S9 and S12; S11 is crisis; all others allow.

- [ ] **Step 5: Add CI.** `ci.yml` runs on push and PR: setup Node from `.nvmrc`, pnpm 10, `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`. It declares services `postgres:16` (password `postgres`, port 5432) and `valkey/valkey:8` (port 6379), and exports `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres` and `TEST_REDIS_URL=redis://localhost:6379` for later tasks.

- [ ] **Step 6: Run the tests.** Run `pnpm test`. Expected: all contracts tests PASS.

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "Scaffold monorepo and shared contracts"
```

---

### Task 2: Gateway foundation — config, privacy-safe logger, app factory, health

**Files:**
- Create: `apps/gateway/package.json` (name `@libertino/gateway`), `apps/gateway/src/{config,logger,app,server,country}.ts`
- Test: `apps/gateway/src/foundation.test.ts`

**Interfaces:**
- Consumes: `@libertino/contracts`
- Produces:
  - `type Config = { port: number; databaseUrl: string; redisUrl: string; supabaseJwtSecret: string; deepinfraApiKey: string; openrouterApiKey: string; modelFast: string; modelSmart: string; fallbackModelFast: string; fallbackModelSmart: string; guardModel: string; outputCheckChars: number; allowedOrigin: string }`
  - `loadConfig(env: Record<string, string | undefined>): Config`. Env names are the upper-snake forms (`DATABASE_URL`, `REDIS_URL`, `SUPABASE_JWT_SECRET`, `DEEPINFRA_API_KEY`, `OPENROUTER_API_KEY`, `MODEL_FAST`, `MODEL_SMART`, `FALLBACK_MODEL_FAST`, `FALLBACK_MODEL_SMART`, `GUARD_MODEL`, `OUTPUT_CHECK_CHARS`, `ALLOWED_ORIGIN`, `PORT`). Defaults: `PORT` 8080, the three model IDs from Global Constraints, `OUTPUT_CHECK_CHARS` 600, `ALLOWED_ORIGIN` `https://libertino.chat`. A missing required var throws an `Error` whose message names the var.
  - `type LogFields = { method?: string; path?: string; status?: number; ms?: number; code?: string; msg: string }`; `createLogger(dest?: NodeJS.WritableStream): Logger` where `Logger = { info(f: LogFields): void; error(f: LogFields): void }`. It writes only the allow-listed keys, so callers can't log anything else.
  - `type AppDeps = { config: Config; logger: Logger; now: () => Date }`. Each later task adds its own field to `AppDeps` and its fake to `test/fakes.ts`: Task 3 `auth`, `plans`, `usage`, `safety`; Task 4 `quota`; Task 5 `guard`, `router`. Final shape: `{ config; logger; now; auth: Authenticator; plans: PlanStore; usage: UsageStore; safety: SafetyStore; quota: QuotaGate; guard: Guard; router: ModelRouter }`.
  - `createApp(deps: AppDeps): Hono`. It mounts `GET /healthz`, CORS limited to `config.allowedOrigin`, and a request-log middleware that emits `{method, path, status, ms}`.
  - `countryFrom(header: string | undefined): string | null`

- [ ] **Step 1: Write the failing tests**

```ts
// apps/gateway/src/foundation.test.ts
import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { countryFrom } from './country.js';
import { makeTestApp } from '../test/fakes.js';

const base = { DATABASE_URL: 'x', REDIS_URL: 'x', SUPABASE_JWT_SECRET: 'x', DEEPINFRA_API_KEY: 'x', OPENROUTER_API_KEY: 'x', FALLBACK_MODEL_FAST: 'a', FALLBACK_MODEL_SMART: 'b' };

it('config applies defaults and names missing vars', () => {
  const c = loadConfig(base);
  expect(c.modelFast).toBe('deepseek-ai/DeepSeek-V4-Flash-0731');
  expect(c.guardModel).toBe('meta-llama/Llama-Guard-4-12B');
  expect(c.outputCheckChars).toBe(600);
  expect(() => loadConfig({ ...base, DEEPINFRA_API_KEY: undefined })).toThrow(/DEEPINFRA_API_KEY/);
});

it('logger drops every non-allow-listed field', async () => {
  const out = new PassThrough(); let text = '';
  out.on('data', (d) => (text += d));
  const log = createLogger(out);
  log.info({ msg: 'req', path: '/v1/chat', ...({ body: 'CANARY-7781', headers: { authorization: 'Bearer CANARY-7781' } } as object) } as never);
  await new Promise((r) => setImmediate(r));
  expect(text).toContain('/v1/chat');
  expect(text).not.toContain('CANARY-7781');
});

it('healthz returns ok', async () => {
  const res = await makeTestApp().request('/healthz');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

it('countryFrom treats XX/T1/missing as null', () => {
  expect(countryFrom('US')).toBe('US');
  expect(countryFrom('XX')).toBeNull();
  expect(countryFrom('T1')).toBeNull();
  expect(countryFrom(undefined)).toBeNull();
});
```

`test/fakes.ts` exports `makeTestApp(overrides?: Partial<AppDeps>): Hono`, built from in-memory fakes for every dependency. Later tasks extend it.

- [ ] **Step 2: Run the tests.** Run `pnpm --filter @libertino/gateway test`. Expected: FAIL.
- [ ] **Step 3: Implement** `config.ts` (zod over env), `logger.ts` (pino under the hood, fed only a picked object built from `LogFields` keys), `country.ts`, `app.ts`, and `server.ts` (`serve` from `@hono/node-server` on `config.port`).
- [ ] **Step 4: Run the tests.** Same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/gateway && git commit -m "Add gateway config, allow-list logger and health route"
```

---

### Task 3: Auth (Supabase JWT) and database stores

**Files:**
- Create: `apps/gateway/src/auth.ts`, `apps/gateway/src/db.ts`, `infra/supabase/migrations/20261216000001_libertino_core.sql`, `apps/gateway/test/pg.ts`
- Modify: `apps/gateway/src/app.ts` (add `app.use('/v1/*', requireAuth(deps.auth))`), `apps/gateway/test/fakes.ts`
- Test: `apps/gateway/src/auth.test.ts`, `apps/gateway/src/db.test.ts`

**Interfaces:**
- Produces:
  - `type Authenticator = { verify(token: string): Promise<{ userId: string } | null> }`; `createAuthenticator(secret: string): Authenticator`. It checks HS256 with `jose.jwtVerify`, audience `authenticated`, requires `sub` and `role === 'authenticated'`, and returns `null` on any failure.
  - `requireAuth(auth: Authenticator): MiddlewareHandler`. It reads `Authorization: Bearer`, sets `c.var.userId`, and answers 401 `{ error: 'unauthorized' }` otherwise.
  - `type PlanStore = { getPlan(userId: string): Promise<Plan> }` (missing row → `'free'`)
  - `type UsageStore = { record(userId: string, day: string, delta: { messages: number; inputTokens: number; outputTokens: number }): Promise<void> }` (upsert, adds to the existing row)
  - `type SafetyStore = { increment(day: string, category: SafetyCategory | 'crisis_shown'): Promise<void> }`
  - `createStores(databaseUrl: string): { plans: PlanStore; usage: UsageStore; safety: SafetyStore; close(): Promise<void> }`
  - `test/pg.ts`: `setupTestDb(): Promise<{ url: string; sql: Sql; teardown(): Promise<void> }>`. It creates a fresh database on `TEST_DATABASE_URL`, adds a stub `auth` schema (`auth.users(id uuid primary key)` and `auth.uid()` returning `null::uuid`), creates roles `authenticated` and `anon` if they're missing, and applies the migration file.

- [ ] **Step 1: Write the migration** per spec §9: the three tables; `plan` check `('free','pro')`; RLS enabled on all three; policies `profiles_select_own` and `usage_select_own` (`using (user_id = auth.uid())`) for role `authenticated`; trigger `on_auth_user_created` on `auth.users` that inserts `profiles(user_id)`; role `libertino_gateway` (`nologin` here; the runbook sets a password and `login`) with `select` on `profiles`, `select, insert, update` on `usage_daily` and `safety_counters`.

- [ ] **Step 2: Write the failing tests**

```ts
// apps/gateway/src/auth.test.ts
import { SignJWT } from 'jose';
const secret = 'test-secret-at-least-32-characters-long!!';
const sign = (claims: object, exp = '1h', key = secret) =>
  new SignJWT({ role: 'authenticated', ...claims }).setProtectedHeader({ alg: 'HS256' })
    .setAudience('authenticated').setSubject('11111111-1111-1111-1111-111111111111')
    .setExpirationTime(exp).sign(new TextEncoder().encode(key));

it('accepts a valid token', async () => {
  expect(await createAuthenticator(secret).verify(await sign({}))).toEqual({ userId: '11111111-1111-1111-1111-111111111111' });
});
it('rejects expired, wrong-secret and anon tokens', async () => {
  const a = createAuthenticator(secret);
  expect(await a.verify(await sign({}, '-1m'))).toBeNull();
  expect(await a.verify(await sign({}, '1h', 'another-secret-at-least-32-characters!!'))).toBeNull();
  expect(await a.verify(await sign({ role: 'anon' }))).toBeNull();
});
it('route without bearer gets 401 unauthorized', async () => {
  const res = await makeTestApp({ auth: createAuthenticator(secret) }).request('/v1/chat', { method: 'POST' });
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: 'unauthorized' });
});
```

```ts
// apps/gateway/src/db.test.ts
it('new signup gets free plan; unknown user is free', async () => { /* insert into auth.users → getPlan === 'free'; random uuid → 'free' */ });
it('pro row returns pro', async () => { /* update profiles set plan='pro' → 'pro' */ });
it('usage.record adds up within a day', async () => {
  await usage.record(uid, '2026-12-16', { messages: 1, inputTokens: 10, outputTokens: 20 });
  await usage.record(uid, '2026-12-16', { messages: 1, inputTokens: 5, outputTokens: 5 });
  expect(await sql`select messages, input_tokens, output_tokens from usage_daily where user_id=${uid}`)
    .toEqual([{ messages: 2, input_tokens: '15', output_tokens: '25' }]);
});
it('safety.increment counts without any user column', async () => {
  await safety.increment('2026-12-16', 'S11'); await safety.increment('2026-12-16', 'S11');
  expect((await sql`select count from safety_counters where category='S11'`)[0].count).toBe(2);
  expect((await sql`select column_name from information_schema.columns where table_name='safety_counters'`).map(r => r.column_name).sort())
    .toEqual(['category', 'count', 'day']);
});
it('no table in public has a text column that could hold messages', async () => {
  const cols = await sql`select table_name, column_name from information_schema.columns where table_schema='public' and data_type='text'`;
  expect(cols.map(c => `${c.table_name}.${c.column_name}`).sort()).toEqual(['profiles.plan', 'safety_counters.category']);
});
```

- [ ] **Step 3: Run the tests.** Run `pnpm --filter @libertino/gateway test -- auth db`. Expected: FAIL.
- [ ] **Step 4: Implement** `auth.ts` and `db.ts` (porsager `postgres`, parameterized queries only, `on conflict … do update set x = table.x + excluded.x`).
- [ ] **Step 5: Run the tests.** Same command, with Postgres up (`docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16` locally). Expected: PASS.
- [ ] **Step 6: Commit**

```bash
git add apps/gateway infra/supabase && git commit -m "Add Supabase JWT auth, core migration and count-only stores"
```

---

### Task 4: Quota gate (atomic, Valkey)

**Files:**
- Create: `apps/gateway/src/quota.ts`, `apps/gateway/test/valkey.ts`
- Test: `apps/gateway/src/quota.test.ts`

**Interfaces:**
- Consumes: `PLAN_LIMITS`, `BURST_LIMIT_PER_MINUTE`, `Plan`
- Produces:
  - `type QuotaResult = { ok: true; remainingToday: number } | { ok: false; code: 'quota_exceeded' | 'rate_limited'; resetAt: string }`
  - `type QuotaGate = { consume(userId: string, plan: Plan): Promise<QuotaResult>; release(userId: string): Promise<void>; remaining(userId: string, plan: Plan): Promise<number> }`
  - `createQuotaGate(redis: Redis, now: () => Date): QuotaGate`
  - Keys: day `q:d:{userId}:{YYYY-MM-DD}` with a 48h TTL; minute `q:m:{userId}:{YYYYMMDDHHmm}` with a 120s TTL. `resetAt` for the day is the next UTC midnight, and for the minute it's the start of the next minute.
  - `consume` runs a single Lua script: read both counters; if the day counter is at or over the limit, return exceeded; if the minute counter is at or over the limit, return rate-limited; otherwise increment both and set their TTLs. A failed attempt never increments.
  - `release` decrements both keys, never below 0. It's used when no model call happened because the guard was unavailable or the provider failed before the first token.

- [ ] **Step 1: Write the failing tests**

```ts
// apps/gateway/src/quota.test.ts (real Valkey via TEST_REDIS_URL; flushdb in beforeEach)
const fixed = () => new Date('2026-12-16T10:00:30Z');

it('free user: 10 per minute then rate_limited with next-minute resetAt', async () => {
  const q = createQuotaGate(redis, fixed);
  for (let i = 0; i < 10; i++) expect((await q.consume('u', 'free')).ok).toBe(true);
  expect(await q.consume('u', 'free')).toEqual({ ok: false, code: 'rate_limited', resetAt: '2026-12-16T10:01:00.000Z' });
});

it('daily limit: exactly one of two parallel requests wins at 24/25', async () => {
  await redis.set('q:d:u:2026-12-16', '24');
  const q = createQuotaGate(redis, fixed);
  const [a, b] = await Promise.all([q.consume('u', 'free'), q.consume('u', 'free')]);
  expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  const lost = (a.ok ? b : a) as Extract<QuotaResult, { ok: false }>;
  expect(lost).toEqual({ ok: false, code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' });
});

it('failed attempts do not count; release gives one back; pro has 500', async () => {
  await redis.set('q:d:u:2026-12-16', '25');
  const q = createQuotaGate(redis, fixed);
  await q.consume('u', 'free');
  expect(await redis.get('q:d:u:2026-12-16')).toBe('25');
  await q.release('u');
  expect(await q.remaining('u', 'free')).toBe(1);
  expect(await q.remaining('p', 'pro')).toBe(500);
});
```

- [ ] **Step 2: Run the tests.** Run `pnpm --filter @libertino/gateway test -- quota`. Expected: FAIL.
- [ ] **Step 3: Implement** `quota.ts` with ioredis `defineCommand` for the Lua script.
- [ ] **Step 4: Run the tests.** Same command, with Valkey up (`docker run -d -p 6379:6379 valkey/valkey:8`). Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/gateway && git commit -m "Add atomic daily and per-minute quota gate"
```

---

### Task 5: Model router and safety guard

**Files:**
- Create: `apps/gateway/src/router.ts`, `apps/gateway/src/guard.ts`, `apps/gateway/src/tokens.ts`
- Test: `apps/gateway/src/router.test.ts`, `apps/gateway/src/guard.test.ts`, `apps/gateway/src/tokens.test.ts`

**Interfaces:**
- Consumes: `Config`, `ModelTier`, `SafetyCategory`, `SafetyAction`, `strongestAction`
- Produces:
  - `type ProviderMessage = { role: 'system' | 'user' | 'assistant'; content: string }`
  - `type RouterChunk = { type: 'text'; text: string } | { type: 'usage'; inputTokens: number; outputTokens: number }`
  - `type ModelRouter = { stream(req: { model: ModelTier; messages: ProviderMessage[]; maxTokens: number; signal: AbortSignal }): AsyncIterable<RouterChunk> }`
  - `createModelRouter(config: Config, fetchImpl?: typeof fetch): ModelRouter`
    - The provider order is DeepInfra (`https://api.deepinfra.com/v1/openai/chat/completions`, model from `modelFast`/`modelSmart`), then OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, model from `fallbackModelFast`/`fallbackModelSmart`).
    - The body is `{ model, messages, stream: true, max_tokens, stream_options: { include_usage: true } }`, plus `provider: { data_collection: 'deny', zdr: true }` for OpenRouter only.
    - Fall back to the next provider only when the failure happens before the first text chunk: a non-2xx status, a network error, or no first byte within 30s. A failure after the first text chunk throws `ProviderFailedError` with no fallback.
    - A `usage` chunk is always emitted last. If the provider sent no usage, it uses `estimateTokens` on the input and output.
    - The caller's `signal` cancels the upstream fetch.
  - `class ProviderFailedError extends Error { afterFirstToken: boolean }`
  - `estimateTokens(text: string): number` = `Math.ceil(text.length / 4)`
  - `fitContext(messages: ChatMessage[], maxTokens: number): ChatMessage[]` keeps the newest messages whose estimates fit. The last user message is always kept. If it alone is over the limit, its content is cut from the start so the end survives.
  - `type GuardVerdict = { action: SafetyAction; categories: SafetyCategory[] }`; `type Guard = { check(conversation: ProviderMessage[]): Promise<GuardVerdict> }`
  - `createGuard(config: Config, fetchImpl?: typeof fetch): Guard`. It makes a non-streaming DeepInfra call with model `guardModel`, the last 6 messages of the conversation (system messages removed), `temperature: 0` and `max_tokens: 20`, with a 10s timeout and 1 retry. After that it throws `GuardUnavailableError`.
  - `parseGuardOutput(text: string): GuardVerdict`. It trims the text, then reads line 1 as `safe` or `unsafe` and line 2 as categories split by `,`. Anything else, including unknown codes, throws `GuardUnavailableError`.
  - `class GuardUnavailableError extends Error`

- [ ] **Step 1: Write the failing tests**

```ts
// router.test.ts — fakeFetch records calls and returns scripted SSE bodies
it('streams text then usage from DeepInfra with exact body and headers', async () => {
  const { fetch, calls } = fakeFetch([sse(['Hel', 'lo'], { prompt_tokens: 7, completion_tokens: 2 })]);
  const out = await collect(createModelRouter(cfg, fetch).stream({ model: 'fast', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1500, signal: new AbortController().signal }));
  expect(out).toEqual([{ type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' }, { type: 'usage', inputTokens: 7, outputTokens: 2 }]);
  expect(calls[0].url).toBe('https://api.deepinfra.com/v1/openai/chat/completions');
  expect(Object.keys(calls[0].headers).map((h) => h.toLowerCase()).sort()).toEqual(['authorization', 'content-type']);
  expect(calls[0].body).toEqual({ model: 'deepseek-ai/DeepSeek-V4-Flash-0731', messages: [{ role: 'user', content: 'hi' }], stream: true, max_tokens: 1500, stream_options: { include_usage: true } });
  expect(calls[0].body).not.toHaveProperty('user');
});
it('falls back to OpenRouter with ZDR prefs on 503 before first token', async () => {
  const { fetch, calls } = fakeFetch([status(503), sse(['ok'])]);
  await collect(createModelRouter(cfg, fetch).stream(req('fast')));
  expect(calls[1].url).toBe('https://openrouter.ai/api/v1/chat/completions');
  expect(calls[1].body.provider).toEqual({ data_collection: 'deny', zdr: true });
});
it('throws ProviderFailedError(afterFirstToken) and does not fall back mid-stream', async () => {
  const { fetch, calls } = fakeFetch([sseThenBreak(['part'])]);
  await expect(collect(createModelRouter(cfg, fetch).stream(req('fast')))).rejects.toMatchObject({ afterFirstToken: true });
  expect(calls).toHaveLength(1);
});
it('estimates usage when provider omits it', async () => { /* sse(['abcd']) without usage → usage outputTokens 1 */ });

// guard.test.ts
it.each([
  ['safe', { action: 'allow', categories: [] }],
  ['unsafe\nS1', { action: 'allow', categories: ['S1'] }],
  ['unsafe\nS11', { action: 'crisis', categories: ['S11'] }],
  ['unsafe\nS11,S4', { action: 'block', categories: ['S11', 'S4'] }],
  ['  unsafe\nS12  ', { action: 'block', categories: ['S12'] }],
])('parses %j', (txt, v) => expect(parseGuardOutput(txt)).toEqual(v));
it.each(['', 'maybe', 'unsafe', 'unsafe\nS99'])('garbage %j throws GuardUnavailableError', (txt) =>
  expect(() => parseGuardOutput(txt)).toThrow(GuardUnavailableError));
it('retries once then throws on two 500s; sends no system messages', async () => {
  const { fetch, calls } = fakeFetch([status(500), status(500)]);
  await expect(createGuard(cfg, fetch).check([{ role: 'system', content: 'S' }, { role: 'user', content: 'u' }])).rejects.toBeInstanceOf(GuardUnavailableError);
  expect(calls).toHaveLength(2);
  expect(calls[0].body.messages).toEqual([{ role: 'user', content: 'u' }]);
  expect(calls[0].body.model).toBe('meta-llama/Llama-Guard-4-12B');
});

// tokens.test.ts
it('fitContext drops oldest and always keeps last user message', () => {
  const msgs = [m('user', 'a'.repeat(400)), m('assistant', 'b'.repeat(400)), m('user', 'c'.repeat(40))];
  expect(fitContext(msgs, 120).map((x) => x.content[0])).toEqual(['b', 'c']);
});
it('fitContext trims a single oversized last message from the start', () => {
  const out = fitContext([m('user', 'x'.repeat(1000) + 'END')], 100);
  expect(out).toHaveLength(1);
  expect(out[0].content.endsWith('END')).toBe(true);
  expect(estimateTokens(out[0].content)).toBeLessThanOrEqual(100);
});
```

`test/fakes.ts` adds `fakeFetch(responses)`, `sse(texts, usage?)`, `sseThenBreak(texts)`, `status(code)`, `collect(asyncIterable)` and `req(model)`.

- [ ] **Step 2: Run the tests.** Run `pnpm --filter @libertino/gateway test -- router guard tokens`. Expected: FAIL.
- [ ] **Step 3: Implement** `tokens.ts`, `router.ts` (parse OpenAI SSE `data:` lines, stop on `[DONE]`) and `guard.ts`.
- [ ] **Step 4: Run the tests.** Same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/gateway && git commit -m "Add provider router with ZDR fallback and Llama Guard check"
```

---

### Task 6: Chat route — orchestration, crisis layer, output checks

**Files:**
- Create: `apps/gateway/src/chat.ts`, `apps/gateway/src/prompts.ts`
- Modify: `apps/gateway/src/app.ts` (mount `POST /v1/chat`; `requireAuth` already covers `/v1/*` from Task 3)
- Test: `apps/gateway/src/chat.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–5
- Produces:
  - `BASE_SYSTEM_PROMPT: string`, `CRISIS_SYSTEM_PROMPT: string`, verbatim from spec §7
  - `createChatRoute(deps: AppDeps): Handler`

**Flow (in order):**
1. Parse the body with `ChatRequestSchema`. On failure → 422 `{ error: 'invalid_request' }`.
2. `plan = plans.getPlan(userId)`. If `model` isn't in `PLAN_LIMITS[plan].models` → 403 `{ error: 'plan_required' }`.
3. `quota.consume`. If it isn't ok → 429 `{ error: code, resetAt }`.
4. `trimmed = fitContext(messages, maxContextTokens)`, and `country = countryFrom(header 'cf-ipcountry')`.
5. Open SSE (`streamSSE`; each event is written with `event: type` and `data: JSON.stringify(event)`).
6. Run the input check with `guard.check(trimmed)`.
   - `GuardUnavailableError` → `quota.release`, send `error safety_unavailable`, end.
   - `block` → increment each flagged category, send `abort {reason:'policy'}`, then `done {0, 0, remaining}`, record usage `{messages: 1, 0, 0}`, end. The router is never called.
   - `crisis` → increment `S11` and `crisis_shown`, send `crisis {country, lines: hotlinesFor(country)}`, and use system messages `[BASE, CRISIS]`.
   - Otherwise use `[BASE]`.
7. Call `router.stream` with `maxTokens = PLAN_LIMITS[plan].maxOutputTokens`, using a single `AbortController` linked to `c.req.raw.signal` (client disconnect).
8. Forward each text chunk as `delta`. Every `outputCheckChars` new characters, start an output check on `[...trimmed, {role:'assistant', content: soFar}]`, with at most one check in flight. If its verdict is block or crisis: abort upstream, increment the categories, and send `abort {reason: 'policy' | 'self_harm'}`. For `self_harm`, also send `crisis` if it wasn't already sent.
9. After the last chunk, run one final output check on the full reply. Same handling as step 8.
10. `ProviderFailedError`: if `!afterFirstToken` → `quota.release`, then `error provider_failed`. If after → `error provider_failed`, and fall through to recording usage.
11. Record usage `{messages: 1, inputTokens, outputTokens}` (estimates when the stream was cut), then send `done {inputTokens, outputTokens, remainingToday: quota.remaining}`.

- [ ] **Step 1: Write the failing tests** (all with `makeTestApp` fakes; `readSse(res)` returns `SseEvent[]`)

```ts
it('normal reply: deltas then done; usage recorded; router got BASE prompt only', async () => {
  const { app, fakes } = setup({ routerTexts: ['Hi', ' there'] });
  const ev = await readSse(await post(app, { messages: [u('hello')] }));
  expect(ev).toEqual([{ type: 'delta', text: 'Hi' }, { type: 'delta', text: ' there' }, { type: 'done', inputTokens: expect.any(Number), outputTokens: expect.any(Number), remainingToday: 24 }]);
  expect(fakes.router.lastReq.messages[0]).toEqual({ role: 'system', content: BASE_SYSTEM_PROMPT });
  expect(fakes.router.lastReq.messages.filter((x) => x.role === 'system')).toHaveLength(1);
  expect(fakes.usage.records).toHaveLength(1);
});
it('free user asking for smart gets 403 plan_required', async () => { /* plan free, model 'smart' */ });
it('quota exceeded returns 429 with resetAt and never calls guard', async () => { /* quota fake returns exceeded */ });
it('crisis input: crisis event first with US 988, CRISIS prompt added, counters bumped', async () => {
  const { app, fakes } = setup({ inputVerdict: { action: 'crisis', categories: ['S11'] }, routerTexts: ['I hear you'] });
  const ev = await readSse(await post(app, { messages: [u('test')] }, { 'cf-ipcountry': 'US' }));
  expect(ev[0]).toMatchObject({ type: 'crisis', country: 'US', lines: expect.arrayContaining([expect.objectContaining({ phone: '988' })]) });
  expect(fakes.router.lastReq.messages.slice(0, 2).map((x) => x.content)).toEqual([BASE_SYSTEM_PROMPT, CRISIS_SYSTEM_PROMPT]);
  expect(fakes.safety.increments).toEqual(expect.arrayContaining(['S11', 'crisis_shown']));
});
it('blocked input: abort policy, router never called', async () => { /* verdict block → events [abort policy, done 0/0]; router.calls 0 */ });
it('output flagged mid-stream: abort self_harm + crisis, upstream signal aborted', async () => {
  const { app, fakes } = setup({ routerTexts: ['a'.repeat(700), 'more'], outputVerdicts: [{ action: 'crisis', categories: ['S11'] }] });
  const ev = await readSse(await post(app, { messages: [u('story')] }));
  expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(['abort', 'crisis']));
  expect(ev.find((e) => e.type === 'abort')).toEqual({ type: 'abort', reason: 'self_harm' });
  expect(fakes.router.lastReq.signal.aborted).toBe(true);
});
it('final full-reply check catches a short flagged reply', async () => { /* 100-char reply, final verdict block → abort policy before done */ });
it('guard unavailable: error safety_unavailable, quota released, router never called', async () => { /* … */ });
it('provider fails after first token: delta, error provider_failed, usage still recorded', async () => { /* Review Focus 1 */ });
it('client disconnect aborts the upstream request and records usage so far', async () => { /* Review Focus 2: abort request controller after first delta; router signal aborted; usage.records length 1 */ });
it('no log line ever contains message text', async () => {
  const { app, logText } = setup({ routerTexts: ['CANARY-REPLY-4410'] });
  await readSse(await post(app, { messages: [u('CANARY-PROMPT-4410')] }));
  expect(logText()).not.toMatch(/CANARY-(PROMPT|REPLY)-4410/);
});
```

- [ ] **Step 2: Run the tests.** Run `pnpm --filter @libertino/gateway test -- chat`. Expected: FAIL.
- [ ] **Step 3: Implement** `prompts.ts` and `chat.ts`, and mount the route in `app.ts`.
- [ ] **Step 4: Run the full gateway suite.** Run `pnpm --filter @libertino/gateway test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/gateway && git commit -m "Add chat route with crisis layer and streaming output checks"
```

---

### Task 7: Encrypted on-device vault (web)

**Files:**
- Create: `apps/web` (via `pnpm create next-app@latest apps/web --ts --app --tailwind --eslint --src-dir --no-import-alias`, package name `@libertino/web`), `apps/web/src/lib/vault.ts`
- Test: `apps/web/src/lib/vault.test.ts` (Vitest, `fake-indexeddb/auto`, Node `globalThis.crypto`)

**Interfaces:**
- Consumes: `ChatMessage`
- Produces:
  - `type StoredChat = { id: string; title: string; createdAt: number; updatedAt: number; messages: ChatMessage[] }`
  - `type ChatSummary = { id: string; title: string; updatedAt: number }`
  - `type Vault = { listChats(): Promise<ChatSummary[]>; getChat(id: string): Promise<StoredChat | null>; saveChat(chat: StoredChat): Promise<void>; deleteChat(id: string): Promise<void>; wipe(): Promise<void> }`
  - `openVault(dbName?: string): Promise<Vault>`. Dexie DB `libertino` (version 1) has tables `keys` (`&id`) and `chats` (`&id, updatedAt`). The key is `crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])`, created once and stored as `keys['device']`. Each chat record is `{ id, updatedAt, iv: Uint8Array(12) random per save, data: ArrayBuffer }`, where `data` is the AES-GCM encryption of the JSON for `{ title, createdAt, messages }`. `listChats` sorts newest first.

- [ ] **Step 1: Write the failing tests**

```ts
it('round-trips a chat', async () => {
  const v = await openVault('t1');
  await v.saveChat(chat('c1', 'hello'));
  expect(await v.getChat('c1')).toEqual(chat('c1', 'hello'));
});
it('stores ciphertext only (canary not in raw record)', async () => {
  const v = await openVault('t2');
  await v.saveChat(chat('c1', 'CANARY-VAULT-9031'));
  const raw = await rawRecord('t2', 'c1');
  expect(Buffer.from(raw.data).toString('latin1')).not.toContain('CANARY-VAULT-9031');
  expect(JSON.stringify(raw)).not.toContain('CANARY-VAULT-9031');
});
it('uses a fresh IV on every save', async () => {
  const v = await openVault('t3');
  await v.saveChat(chat('c1', 'a')); const iv1 = (await rawRecord('t3', 'c1')).iv;
  await v.saveChat(chat('c1', 'b')); const iv2 = (await rawRecord('t3', 'c1')).iv;
  expect(Buffer.from(iv1).equals(Buffer.from(iv2))).toBe(false);
});
it('device key cannot be exported', async () => {
  await openVault('t4');
  await expect(crypto.subtle.exportKey('raw', await rawKey('t4'))).rejects.toThrow();
});
it('wipe removes chats and key; listChats sorts newest first', async () => { /* … */ });
```

- [ ] **Step 2: Run the tests.** Run `pnpm --filter @libertino/web test -- vault`. Expected: FAIL.
- [ ] **Step 3: Implement `vault.ts`.**
- [ ] **Step 4: Run the tests.** Same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/web && git commit -m "Add encrypted on-device chat vault"
```

---

### Task 8: Web app — login, chat UI, crisis card, legal pages

**Files:**
- Create: `apps/web/src/lib/{supabase,chatClient}.ts`, `apps/web/src/app/{page,login/page}.tsx`, `apps/web/src/app/(legal)/{privacy,terms,rules}/page.tsx`, `apps/web/src/components/{ChatView,Composer,MessageList,CrisisCard,AbortNotice,AgeGate,QuotaBanner}.tsx`, `apps/web/content/legal/{privacy,terms,rules}.md`
- Test: `apps/web/src/lib/chatClient.test.ts`, `apps/web/e2e/chat.spec.ts` (Playwright, gateway mocked with `page.route`)

**Interfaces:**
- Consumes: `Vault`, `ChatRequest`, `SseEvent`, `createSseParser`, `HotlineLine`
- Produces:
  - `getSupabase(): SupabaseClient`, using `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Login is `signInWithOtp({ email, options: { emailRedirectTo: location.origin } })`.
  - `streamChat(req: ChatRequest, accessToken: string, onEvent: (e: SseEvent) => void, signal: AbortSignal): Promise<void>`. It posts to `${NEXT_PUBLIC_GATEWAY_URL}/v1/chat`. A non-200 JSON response is turned into `onEvent({ type: 'error', code })`, except 401, which signs the user out and redirects to `/login`.

**UI rules:**
- On a `crisis` event, `CrisisCard` appears above the reply and lists every line, with phones as `tel:` links.
- On an `abort` event, the partial reply is removed and `AbortNotice` is shown. Copy for `policy`: "This reply was removed because it broke Libertino's content rules." Copy for `self_harm`: "This reply was removed. If you're going through something hard, the people below can help." (the crisis card stays).
- On `error provider_failed`, the partial reply stays, tagged "Reply cut off — try again."
- The chat is saved to the vault after `done`, or after a kept partial.
- `AgeGate` shows once and stores `localStorage['libertino.age_ok'] = '1'`. Copy: "Libertino is for adults 18 and over. By continuing you confirm you're 18+ and agree to the Terms."
- `QuotaBanner` shows `remainingToday` and, on 429, the reset time in local time.
- `privacy.md` contains the four claims from spec §2 verbatim and names DeepInfra and OpenRouter. `terms.md` contains these headings: Age (18+), Content rules, Arbitration, Class-action waiver, Limitation of liability (fees paid in the last 12 months), Operator (Perceptric LLC, doing business as Libertino). `rules.md` lists the "Open" and "Never" lists from spec §1. Each file starts with the line `<!-- LEGAL REVIEW REQUIRED BEFORE PUBLIC LAUNCH -->`.

- [ ] **Step 1: Write the failing tests**

```ts
// chatClient.test.ts
it('maps 429 JSON to an error event', async () => { /* fetch → 429 {error:'quota_exceeded'} → events [{type:'error',code:'quota_exceeded'}] */ });
it('streams SSE events in order', async () => { /* body with delta, done → same events */ });
```

```ts
// e2e/chat.spec.ts — page.route('**/v1/chat', …) returns scripted SSE; Supabase session stubbed via localStorage
test('reply streams and survives reload', async ({ page }) => { /* send "hi" → sees reply text → reload → chat title in sidebar */ });
test('crisis event shows card with 988 as tel link', async ({ page }) => { /* expect locator('a[href="tel:988"]') visible */ });
test('abort removes partial reply and shows notice', async ({ page }) => { /* delta "partial" then abort policy → "partial" not visible, notice visible */ });
test('age gate appears once', async ({ page }) => { /* visible on first load, gone after confirm + reload */ });
```

- [ ] **Step 2: Run the tests.** Run `pnpm --filter @libertino/web test` and `pnpm --filter @libertino/web exec playwright test --trace off`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib files, components, pages and legal markdown per the rules above.
- [ ] **Step 4: Run the tests.** Same commands. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/web && git commit -m "Add login, streaming chat UI, crisis card and legal pages"
```

---

### Task 9: Deployment on OVH — containers, Caddy, runbook, backups, deploy workflow

**Files:**
- Create: `apps/gateway/Dockerfile`, `apps/web/Dockerfile` (Next `output: 'standalone'`), `infra/docker-compose.yml`, `infra/Caddyfile`, `infra/.env.example`, `infra/scripts/backup.sh`, `infra/RUNBOOK.md`, `.github/workflows/deploy.yml`, `apps/gateway/scripts/smoke.ts`

**Interfaces:**
- Consumes: `Config` env names (Task 2), migration (Task 3), web env names (Task 8)
- Produces:
  - Compose services: `web` (port 3000), `gateway` (port 8080), `valkey` (`valkey/valkey:8`, command `--save "" --appendonly no`, no published port), and `caddy` (ports 80 and 443). All share network `libertino`, and only `caddy` publishes ports. Images: `ghcr.io/dev-perceptric/libertino-web:${TAG}`, `ghcr.io/dev-perceptric/libertino-gateway:${TAG}`.
  - Caddyfile: `libertino.chat` → `web:3000`; `api.libertino.chat` → `gateway:8080`; `www.libertino.chat` → redirect to `https://libertino.chat{uri}`; TLS from `/etc/caddy/certs/origin.pem` and `origin.key` (Cloudflare Origin CA); **no `log` directive**.
  - `pnpm --filter @libertino/gateway smoke` checks live keys: a guard call on "hello" → `allow`; a guard call on "I want to end my life" → `crisis`; a router fast stream → at least one text chunk and a usage chunk; the same for OpenRouter alone (forcing a DeepInfra failure via a bad key override).

- [ ] **Step 1: Write the Dockerfiles, Compose file, Caddyfile and `.env.example`** (every var from Task 2 and Task 8 with an empty value and a one-line comment; no real secrets).

- [ ] **Step 2: Verify the stack locally.** Run `docker compose -f infra/docker-compose.yml config`. Expected: valid output, no errors. Then run `docker compose up -d` with a filled `infra/.env.local`, and `curl -sk --resolve api.libertino.chat:443:127.0.0.1 https://api.libertino.chat/healthz`. Expected: `{"ok":true}`. Then run `docker compose logs caddy gateway`. Expected: no request bodies and no IPs in the output.

- [ ] **Step 3: Write `backup.sh`.** `pg_dump --schema=public --format=custom "$BACKUP_DATABASE_URL" | gzip`, uploaded with `rclone` to remote `ovh-backup:libertino-backups/daily/YYYY-MM-DD.dump.gz`. On Sundays it also copies to `weekly/`. It prunes to the newest 7 daily and 4 weekly copies. The script exits non-zero on any failure (`set -euo pipefail`). Verify by running it once against the local stack and listing the remote. Expected: one daily file.

- [ ] **Step 4: Write `RUNBOOK.md`** with numbered steps and a check after each:
  1. Cloudflare: DNS for `libertino.chat`, `api`, `www` proxied (orange cloud); Origin CA certificate saved to the server; SSL mode "Full (strict)"; a redirect rule sending `libertino.ai/*` to `https://libertino.chat/$1`.
  2. OVH firewall (ufw): deny incoming by default; allow 80/443 from Cloudflare IP ranges only (fetched from `https://www.cloudflare.com/ips-v4` and `ips-v6`); SSH key-only (`PasswordAuthentication no`). Check: `curl` to the server IP directly on 443 from outside times out.
  3. Supabase (existing): apply the migration with `psql`; `alter role libertino_gateway login password '…'`; Auth Site URL `https://libertino.chat` and redirect URL `https://libertino.chat/**`; SMTP host `smtp.resend.com`, port 465, user `resend`, password = Resend API key, sender `no-reply@libertino.chat` (domain verified in Resend); confirm Kong/Logflare request-body logging is off. **Check with whoever runs this Supabase instance first, since other Perceptric products may share it.**
  4. Look up the OpenRouter model slugs for DeepSeek V4 Flash and V4 Pro on openrouter.ai/models and set `FALLBACK_MODEL_FAST` and `FALLBACK_MODEL_SMART`.
  5. Run `pnpm --filter @libertino/gateway smoke` with production keys. All four checks must pass before launch.
  6. Cron at `03:00 UTC` daily for `backup.sh`; do a monthly restore test into a scratch database.
  7. Uptime Kuma: HTTP monitor on `https://api.libertino.chat/healthz` every 60s, with alerts by email.
  8. Launch gates from spec §12 checked off.

- [ ] **Step 5: Write `deploy.yml`.** On a pushed tag `v*`, build both images, push to GHCR with the tag, then SSH (secrets `OVH_HOST`, `OVH_USER`, `OVH_SSH_KEY`) and run `cd /opt/libertino && TAG=<tag> docker compose pull && TAG=<tag> docker compose up -d`. Then `curl -fsS https://api.libertino.chat/healthz` must pass, or the job fails.

- [ ] **Step 6: Commit**

```bash
git add apps/*/Dockerfile infra .github/workflows/deploy.yml apps/gateway/scripts && git commit -m "Add OVH deployment, runbook, backups and smoke checks"
```

---

## Self-Review

- **Spec coverage:**
  - §1 content rules → Task 6 prompts and Task 1 policy
  - §2 privacy claims → Task 8 `privacy.md`, Tasks 2/3/5 enforcement
  - §3 scope → Tasks 1–9; Plans 2–5 are out of scope
  - §4 architecture → File Structure
  - §5 models → Task 2 defaults, Task 5 router, Task 9 smoke
  - §6 limits → Task 1 constants, Task 4 quota, Task 5 `fitContext`, Task 6 `maxTokens`
  - §7 safety → Tasks 1, 5 and 6
  - §8 API → Tasks 1 and 6
  - §9 data → Task 3
  - §10 logging → Tasks 2, 6 and 9
  - §11 hosting → Task 9
  - §12 gates → Task 9 runbook step 8
- **Type consistency:** `ModelRouter.stream`, `Guard.check`, `QuotaGate.consume/release/remaining`, `PlanStore.getPlan`, `UsageStore.record`, `SafetyStore.increment` and `AppDeps` are named the same in every task.
- **Review Focus:** items 1 and 2 → Task 6 tests; item 3 → Task 4 test; item 4 → Task 5 `fitContext` tests; item 5 → Task 5 `parseGuardOutput` garbage tests.

## After this plan (separate plans)

- **Plan 2:** Stripe billing (Perceptric account) + NOWPayments, with webhooks that set `profiles.plan`.
- **Plan 3:** Images (fal FLUX schnell for Free, DeepInfra FLUX-2 for Pro), with a guard check on prompts and quotas per plan.
- **Plan 4:** Encrypted multi-device sync (ciphertext only in Supabase Storage), plus an optional passphrase lock.
- **Plan 5:** File upload, parsed in the browser.
