import type { Context, Handler } from 'hono';
import { stream } from 'hono/streaming';
import {
  PLAN_LIMITS,
  SEALED_CHECK_HEADER,
  SEALED_CHECK_MAX_TOKENS,
  SEALED_CHECK_MODELS,
  SEALED_MODELS,
  SEALED_REMAINING_HEADER,
  SEALED_SPEND_PER_DAY,
  SEALED_VOICE_MODEL,
  type Plan,
  type SealedStatus,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';
import { countryFrom } from './country.js';
import type { SealedReply } from './sealedUpstream.js';

// Sealed chat, seen from the gateway. The browser encrypts each body to a Tinfoil enclave it has verified, so what
// passes through here is bytes nobody at Libertino can read. The gateway checks the login and the limits, adds the
// API key and passes the bytes on. Tinfoil's enclave enforces three headers over the sealed body: the model, the
// reply length and the number of replies. That is how plan limits hold without reading anything.

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY = 429;
const HTTP_BAD_GATEWAY = 502;
const HTTP_UNAVAILABLE = 503;

const NONCE = /^[0-9a-f]{32,128}$/;
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
const MAX_EXCLUDED = 32;
const CHARS_PER_TOKEN = 4;
// What a reply costs per million tokens when Tinfoil's usage report is missing, for example because the reader left
// mid-reply. Set to the dearest model, so leaving early never makes a message cheaper than it was.
const WORST_INPUT_USD = 4;
const WORST_OUTPUT_USD = 20;
const MILLION = 1_000_000;

export type Metrics = { inputTokens: number; outputTokens: number; costUsd: number | null };

// "prompt=1000,completion=500,total=1500,model=m,cost_usd=0.002". Fields can be added, so it is read as a map.
export const parseMetrics = (value: string | undefined): Metrics | null => {
  if (!value) return null;
  const fields = new Map(value.split(',').map((part) => {
    const at = part.indexOf('=');
    return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
  }));
  const number = (name: string): number | null => {
    const n = Number(fields.get(name) || Number.NaN);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const inputTokens = number('prompt');
  const outputTokens = number('completion');
  if (inputTokens === null || outputTokens === null) return null;
  return { inputTokens, outputTokens, costUsd: number('cost_usd') };
};

const costOf = (inputTokens: number, outputTokens: number): number =>
  (inputTokens * WORST_INPUT_USD + outputTokens * WORST_OUTPUT_USD) / MILLION;

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);
const nextMidnight = (d: Date): string => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();

type Admitted = { model: string; maxTokens: number | null; remainingToday: number | null; release: () => Promise<void>; messages: number };
type Refused = { status: 400 | 403 | 429; error: string; resetAt?: string };

export const createSealedStatusRoute = (deps: AppDeps): Handler => (c) => {
  const body: SealedStatus = { enabled: deps.sealed !== null, country: countryFrom(c.req.header('cf-ipcountry')) };
  return c.json(body);
};

const off = (c: Context) => c.json({ error: 'sealed_off' }, HTTP_UNAVAILABLE);
const badRequest = (c: Context) => c.json({ error: 'invalid_request' }, HTTP_BAD_REQUEST);

// GET /sealed/router-attestation: which Tinfoil router to use, with its proof. The browser checks the proof itself.
// Relaying it means Tinfoil never sees a person's IP address. Every router named here becomes one we may forward to.
export const createRouterAttestationRoute = (deps: AppDeps): Handler => async (c) => {
  if (!deps.sealed) return off(c);
  const nonce = c.req.query('nonce') ?? '';
  const exclude = c.req.query('exclude');
  if (!NONCE.test(nonce)) return badRequest(c);
  const excluded = exclude ? exclude.split(',') : [];
  if (excluded.length > MAX_EXCLUDED || !excluded.every((host) => HOST.test(host))) return badRequest(c);
  try {
    const { host, document } = await deps.sealed.upstream.router(nonce, excluded);
    if (host && HOST.test(host)) {
      await deps.sealed.hosts.remember(host);
      c.header('Tinfoil-Router-Host', host);
    }
    c.header('Content-Type', document.contentType);
    return c.body(document.body, document.status as 200);
  } catch {
    deps.logger.error({ msg: 'sealed router', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
};

// GET /sealed/.well-known/tinfoil-attestation: a fresh proof from a router we already know.
export const createAttestationRoute = (deps: AppDeps): Handler => async (c) => {
  if (!deps.sealed) return off(c);
  const nonce = c.req.query('nonce') ?? '';
  const host = c.req.query('enclave') ?? '';
  if (!NONCE.test(nonce) || !HOST.test(host)) return badRequest(c);
  if (!(await deps.sealed.hosts.known(host))) return c.json({ error: 'unknown_enclave' }, HTTP_FORBIDDEN);
  try {
    const document = await deps.sealed.upstream.attestation(host, nonce);
    c.header('Content-Type', document.contentType);
    return c.body(document.body, document.status as 200);
  } catch {
    deps.logger.error({ msg: 'sealed proof', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
};

const enclaveHost = (value: string | undefined): string | null => {
  try {
    const url = new URL(value ?? '');
    const bare = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password && !url.port;
    return url.protocol === 'https:' && bare && HOST.test(url.hostname) ? url.hostname : null;
  } catch {
    return null;
  }
};

const NOTHING = async () => {};

const admitCheck = async (deps: AppDeps, userId: string, plan: Plan, model: string): Promise<Admitted | Refused> => {
  if (!SEALED_CHECK_MODELS.includes(model)) return { status: HTTP_FORBIDDEN, error: 'plan_required' };
  const gate = await deps.checkQuota.consume(userId, plan);
  if (!gate.ok) return { status: HTTP_TOO_MANY, error: gate.code, resetAt: gate.resetAt };
  return { model, maxTokens: SEALED_CHECK_MAX_TOKENS, remainingToday: null, release: NOTHING, messages: 0 };
};

const admitMessage = async (deps: AppDeps, userId: string, plan: Plan, model: string): Promise<Admitted | Refused> => {
  const info = SEALED_MODELS.find((m) => m.provider === model);
  if (!info || (info.pro && plan !== 'pro')) return { status: HTTP_FORBIDDEN, error: 'plan_required' };
  const gate = await deps.quota.consume(userId, plan);
  if (!gate.ok) return { status: HTTP_TOO_MANY, error: gate.code, resetAt: gate.resetAt };
  return {
    model,
    maxTokens: PLAN_LIMITS[plan].maxOutputTokens,
    remainingToday: gate.remainingToday,
    release: () => deps.quota.release(userId),
    messages: 1,
  };
};

const admitVoice = async (deps: AppDeps, userId: string, model: string): Promise<Admitted | Refused> => {
  if (model !== SEALED_VOICE_MODEL) return { status: HTTP_BAD_REQUEST, error: 'invalid_request' };
  if (!(await deps.voiceLimit.take(userId))) return { status: HTTP_TOO_MANY, error: 'rate_limited' };
  return { model, maxTokens: null, remainingToday: null, release: NOTHING, messages: 0 };
};

const createRelay = (deps: AppDeps, path: '/v1/chat/completions' | '/v1/audio/transcriptions'): Handler<AuthEnv> => async (c) => {
  const sealed = deps.sealed;
  if (!sealed) return off(c);

  // Never pass on a body that isn't sealed.
  const key = c.req.header('ehbp-encapsulated-key');
  const model = c.req.header('x-tinfoil-model') ?? '';
  const host = enclaveHost(c.req.header('x-tinfoil-enclave-url'));
  if (!key || !model || !host) return badRequest(c);
  // The API key goes wherever this header points, so only to routers Tinfoil itself named.
  if (!(await sealed.hosts.known(host))) return c.json({ error: 'unknown_enclave' }, HTTP_FORBIDDEN);

  const body = new Uint8Array(await c.req.arrayBuffer());
  if (body.byteLength === 0) return badRequest(c);

  const userId = c.get('userId');
  const plan = await deps.plans.getPlan(userId);
  const now = deps.now();
  if ((await sealed.spend.today(userId)) >= SEALED_SPEND_PER_DAY[plan]) {
    return c.json({ error: 'quota_exceeded', resetAt: nextMidnight(now) }, HTTP_TOO_MANY);
  }

  const isVoice = path === '/v1/audio/transcriptions';
  const isCheck = !isVoice && c.req.header(SEALED_CHECK_HEADER) === '1';
  const admitted = isVoice
    ? await admitVoice(deps, userId, model)
    : await (isCheck ? admitCheck : admitMessage)(deps, userId, plan, model);
  if ('error' in admitted) {
    return c.json({ error: admitted.error, ...(admitted.resetAt ? { resetAt: admitted.resetAt } : {}) }, admitted.status);
  }

  const upstreamAbort = new AbortController();
  c.req.raw.signal.addEventListener('abort', () => upstreamAbort.abort(), { once: true });

  let reply: SealedReply;
  try {
    reply = await sealed.upstream.send({
      host,
      path,
      body,
      signal: upstreamAbort.signal,
      headers: {
        'Content-Type': c.req.header('content-type') ?? 'application/json',
        'Ehbp-Encapsulated-Key': key,
        'X-Tinfoil-Model': admitted.model,
        'X-Tinfoil-Request-Usage-Metrics': 'true',
        ...(admitted.maxTokens === null
          ? {}
          : { 'X-Tinfoil-Max-Output-Tokens': String(admitted.maxTokens), 'X-Tinfoil-Completion-Count': '1' }),
      },
    });
  } catch {
    await admitted.release();
    deps.logger.error({ msg: 'sealed', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }

  const ok = reply.status >= 200 && reply.status < 300;
  let remainingToday = admitted.remainingToday;
  if (!ok) {
    await admitted.release();
    if (remainingToday !== null) remainingToday += 1;
    deps.logger.error({ msg: 'sealed', code: 'provider_failed', status: reply.status });
  }

  // Best-effort counters: a database blip must not break a reply that already arrived.
  const settle = async (bytesOut: number) => {
    if (!ok) return;
    const metrics = parseMetrics(reply.usage());
    const inputTokens = metrics?.inputTokens ?? Math.min(Math.ceil(body.byteLength / CHARS_PER_TOKEN), PLAN_LIMITS[plan].maxContextTokens);
    const outputTokens = metrics?.outputTokens ?? Math.min(Math.ceil(bytesOut / CHARS_PER_TOKEN), admitted.maxTokens ?? 0);
    try {
      await sealed.spend.add(userId, metrics?.costUsd ?? costOf(inputTokens, outputTokens));
      await deps.usage.record(userId, utcDay(now), { messages: admitted.messages, inputTokens, outputTokens });
    } catch {
      deps.logger.error({ msg: 'usage', code: 'usage_failed' });
    }
  };

  c.status(reply.status as 200);
  c.header('Content-Type', reply.contentType);
  if (reply.nonce) c.header('Ehbp-Response-Nonce', reply.nonce);
  if (remainingToday !== null) c.header(SEALED_REMAINING_HEADER, String(remainingToday));
  return stream(c, async (out) => {
    let bytesOut = 0;
    out.onAbort(() => upstreamAbort.abort());
    try {
      for await (const chunk of reply.body) {
        if (out.aborted) break;
        bytesOut += chunk.byteLength;
        await out.write(chunk);
      }
    } catch (error) {
      // The reader left, or Tinfoil dropped the line. A cut-off sealed body fails to open in the browser, which
      // shows it as a dropped connection.
      if (!upstreamAbort.signal.aborted) {
        deps.logger.error({ msg: 'sealed', code: 'provider_failed' });
        throw error;
      }
    } finally {
      await settle(bytesOut);
    }
  });
};

export const createSealedChatRoute = (deps: AppDeps): Handler<AuthEnv> => createRelay(deps, '/v1/chat/completions');
export const createSealedVoiceRoute = (deps: AppDeps): Handler<AuthEnv> => createRelay(deps, '/v1/audio/transcriptions');
