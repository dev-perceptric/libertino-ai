import type { Context, Handler } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { ChatRequestSchema, PLAN_LIMITS, hotlinesFor, type SseEvent } from '@libertino/contracts';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';
import { countryFrom } from './country.js';
import { GuardUnavailableError, type GuardVerdict } from './guard.js';
import { BASE_SYSTEM_PROMPT, CRISIS_SYSTEM_PROMPT } from './prompts.js';
import { ProviderFailedError, type ProviderMessage } from './router.js';
import { estimateTokens, fitContext } from './tokens.js';

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

const readBody = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
};

const send = async (stream: SSEStreamingApi, event: SseEvent): Promise<void> => {
  if (stream.aborted || stream.closed) return;
  try {
    await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
  } catch {
    // The client is gone; nothing more to deliver.
  }
};

export const createChatRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ChatRequestSchema.safeParse(await readBody(c));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, 422);
  const { messages, model } = parsed.data;

  const userId = c.get('userId');
  const plan = await deps.plans.getPlan(userId);
  const limits = PLAN_LIMITS[plan];
  if (!limits.models.includes(model)) return c.json({ error: 'plan_required' }, 403);

  const gate = await deps.quota.consume(userId, plan);
  if (!gate.ok) return c.json({ error: gate.code, resetAt: gate.resetAt }, 429);

  const trimmed = fitContext(messages, limits.maxContextTokens);
  const country = countryFrom(c.req.header('cf-ipcountry'));
  const day = utcDay(deps.now());

  return streamSSE(c, async (stream) => {
    const upstream = new AbortController();
    const stopUpstream = () => upstream.abort();
    c.req.raw.signal.addEventListener('abort', stopUpstream, { once: true });
    stream.onAbort(stopUpstream);

    let crisisSent = false;
    const countVerdict = async (verdict: GuardVerdict) => {
      for (const category of verdict.categories) await deps.safety.increment(day, category);
    };
    const showCrisis = async () => {
      if (crisisSent) return;
      crisisSent = true;
      await deps.safety.increment(day, 'crisis_shown');
      await send(stream, { type: 'crisis', country, lines: hotlinesFor(country) });
    };
    const finish = async (inputTokens: number, outputTokens: number) => {
      await deps.usage.record(userId, day, { messages: 1, inputTokens, outputTokens });
      const remainingToday = await deps.quota.remaining(userId, plan);
      await send(stream, { type: 'done', inputTokens, outputTokens, remainingToday });
    };
    const failClosed = async () => {
      deps.logger.error({ msg: 'guard', code: 'safety_unavailable' });
      await send(stream, { type: 'error', code: 'safety_unavailable' });
    };

    // Input check.
    let inputVerdict: GuardVerdict;
    try {
      inputVerdict = await deps.guard.check(trimmed);
    } catch (err) {
      if (!(err instanceof GuardUnavailableError)) throw err;
      await deps.quota.release(userId);
      await failClosed();
      return;
    }
    await countVerdict(inputVerdict);
    if (inputVerdict.action === 'block') {
      await send(stream, { type: 'abort', reason: 'policy' });
      await finish(0, 0);
      return;
    }
    const system: ProviderMessage[] = [{ role: 'system', content: BASE_SYSTEM_PROMPT }];
    if (inputVerdict.action === 'crisis') {
      await showCrisis();
      system.push({ role: 'system', content: CRISIS_SYSTEM_PROMPT });
    }
    const providerMessages: ProviderMessage[] = [...system, ...trimmed];

    // Output checks: one in flight at a time, every outputCheckChars new characters.
    let reply = '';
    let stopped = false; // a check flagged the reply or the guard failed
    let inFlight: Promise<void> | null = null;
    let checkedUpTo = 0;
    const handleOutputVerdict = async (verdict: GuardVerdict) => {
      if (stopped) return;
      await countVerdict(verdict);
      if (verdict.action === 'allow') return;
      stopped = true;
      upstream.abort();
      await send(stream, { type: 'abort', reason: verdict.action === 'crisis' ? 'self_harm' : 'policy' });
      if (verdict.action === 'crisis') await showCrisis();
    };
    const runOutputCheck = async (soFar: string) => {
      try {
        await handleOutputVerdict(await deps.guard.check([...trimmed, { role: 'assistant', content: soFar }]));
      } catch (err) {
        if (stopped) return;
        stopped = true;
        upstream.abort();
        if (err instanceof GuardUnavailableError) await failClosed();
        else throw err;
      }
    };

    let providerUsage: { inputTokens: number; outputTokens: number } | null = null;
    try {
      for await (const chunk of deps.router.stream({ model, messages: providerMessages, maxTokens: limits.maxOutputTokens, signal: upstream.signal })) {
        if (stopped) break;
        if (chunk.type === 'usage') {
          providerUsage = { inputTokens: chunk.inputTokens, outputTokens: chunk.outputTokens };
          continue;
        }
        reply += chunk.text;
        await send(stream, { type: 'delta', text: chunk.text });
        if (!inFlight && reply.length - checkedUpTo >= deps.config.outputCheckChars) {
          checkedUpTo = reply.length;
          inFlight = runOutputCheck(reply).finally(() => { inFlight = null; });
        }
      }
    } catch (err) {
      if (err instanceof ProviderFailedError) {
        deps.logger.error({ msg: 'provider', code: 'provider_failed' });
        if (!err.afterFirstToken) {
          await deps.quota.release(userId);
          await send(stream, { type: 'error', code: 'provider_failed' });
          return;
        }
        await send(stream, { type: 'error', code: 'provider_failed' });
      } else if (!upstream.signal.aborted) {
        throw err;
      }
    }

    if (inFlight) await inFlight;
    if (!stopped && !upstream.signal.aborted && reply.length > 0) await runOutputCheck(reply);

    const inputTokens = providerUsage?.inputTokens ?? providerMessages.reduce((n, m) => n + estimateTokens(m.content), 0);
    const outputTokens = providerUsage?.outputTokens ?? estimateTokens(reply);
    await finish(inputTokens, outputTokens);
  });
};
