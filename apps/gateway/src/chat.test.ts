import { it, expect, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { createSseParser, type SseEvent, type Plan } from '@libertino/contracts';
import { BASE_SYSTEM_PROMPT, CRISIS_SYSTEM_PROMPT, estimateTokens } from '@libertino/contracts';
import { createLogger } from './logger.js';
import type { GuardVerdict } from './guard.js';
import type { QuotaResult } from './quota.js';
import {
  makeTestApp, fakeGuard, fakeRouter, fakeUsage, fakeSafety, fakeQuota, fakePlans, TEST_TOKEN, type RouterScript,
} from '../test/fakes.js';

type SetupOpts = {
  plan?: Plan;
  quota?: QuotaResult;
  inputVerdict?: GuardVerdict | 'unavailable';
  outputVerdicts?: (GuardVerdict | 'unavailable')[];
  safety?: ReturnType<typeof fakeSafety>;
  routerTexts?: string[];
  router?: RouterScript;
};

const setup = (opts: SetupOpts = {}) => {
  const fakes = {
    router: fakeRouter({ texts: opts.routerTexts, ...opts.router }),
    guard: fakeGuard({ inputVerdict: opts.inputVerdict, outputVerdicts: opts.outputVerdicts }),
    usage: fakeUsage(),
    safety: opts.safety ?? fakeSafety(),
    quota: fakeQuota(opts.quota),
  };
  const out = new PassThrough();
  let text = '';
  out.on('data', (d) => (text += d));
  const app = makeTestApp({ ...fakes, plans: fakePlans(opts.plan ?? 'free'), logger: createLogger(out) });
  return { app, fakes, logText: () => text };
};

// Long enough that it can't still turn out to be a refusal.
const LONG_OPENING = 'The rain came in off the harbor that night. '.repeat(8);

const u = (content: string) => ({ role: 'user' as const, content });

const post = (app: ReturnType<typeof makeTestApp>, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  app.request('/v1/chat', {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });

const readSse = async (res: Response): Promise<SseEvent[]> => {
  expect(res.status).toBe(200);
  const events: SseEvent[] = [];
  const parser = createSseParser((e) => events.push(e));
  parser.push(await res.text());
  return events;
};

it('normal reply: deltas then done; usage recorded; router got BASE prompt only', async () => {
  const { app, fakes } = setup({ routerTexts: ['Hi', ' there'] });
  const ev = await readSse(await post(app, { messages: [u('hello')] }));
  expect(ev).toEqual([{ type: 'delta', text: 'Hi' }, { type: 'delta', text: ' there' }, { type: 'done', inputTokens: expect.any(Number), outputTokens: expect.any(Number), remainingToday: 24 }]);
  expect(fakes.router.lastReq.messages[0]).toEqual({ role: 'system', content: BASE_SYSTEM_PROMPT });
  expect(fakes.router.lastReq.messages.filter((x) => x.role === 'system')).toHaveLength(1);
  expect(fakes.router.lastReq.maxTokens).toBe(1500);
  expect(fakes.usage.records).toHaveLength(1);
  expect(fakes.usage.records[0]).toMatchObject({ userId: '11111111-1111-1111-1111-111111111111', day: '2026-12-16', delta: { messages: 1, inputTokens: 5, outputTokens: 7 } });
});

it('pro user gets the pro reply budget and may use smart', async () => {
  const { app, fakes } = setup({ plan: 'pro', routerTexts: ['ok'] });
  await readSse(await post(app, { messages: [u('hello')], model: 'smart' }));
  expect(fakes.router.lastReq.maxTokens).toBe(4000);
  expect(fakes.router.lastReq.model).toBe('smart');
});

it('invalid body returns 422 invalid_request and consumes nothing', async () => {
  const { app, fakes } = setup();
  const res = await post(app, { messages: [] });
  expect(res.status).toBe(422);
  expect(await res.json()).toEqual({ error: 'invalid_request' });
  const bad = await app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${TEST_TOKEN}` }, body: 'not json' });
  expect(bad.status).toBe(422);
  expect(fakes.quota.state.consumed).toBe(0);
});

it('free user asking for smart gets 403 plan_required', async () => {
  const { app, fakes } = setup({ plan: 'free' });
  const res = await post(app, { messages: [u('hi')], model: 'smart' });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'plan_required' });
  expect(fakes.quota.state.consumed).toBe(0);
});

it('quota exceeded returns 429 with resetAt and never calls guard', async () => {
  const { app, fakes } = setup({ quota: { ok: false, code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' } });
  const res = await post(app, { messages: [u('hi')] });
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({ error: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' });
  expect(fakes.guard.checks).toHaveLength(0);
});

it('an earlier refusal is not sent back to the model, but the safety check still reads the whole chat', async () => {
  const { app, fakes } = setup({ routerTexts: ['ok'] });
  const refusal = { role: 'assistant' as const, content: "I can't fulfill that request." };
  await readSse(await post(app, { messages: [u('a story'), refusal, u('please try again')] }));
  expect(fakes.router.lastReq.messages.slice(1)).toEqual([{ role: 'user', content: 'a story\n\nplease try again' }]);
  expect(fakes.guard.checks[0]).toMatchObject({ roles: ['user', 'assistant', 'user'] });
});

it('a refusal is replaced by a second model, which is named and safety-checked', async () => {
  const { app, fakes } = setup({ router: { byModel: { open: ["I can't help with that."], 'glm-flash': ['Once upon a time.'] } } });
  const ev = await readSse(await post(app, { messages: [u('a story')], model: 'open' }));
  expect(ev[0]).toEqual({ type: 'delta', text: 'Once upon a time.' });
  expect(ev.at(-1)).toMatchObject({ type: 'done', answeredBy: 'glm-flash', inputTokens: 10 });
  expect(fakes.guard.checks.at(-1)).toMatchObject({ lastContent: 'Once upon a time.' });
  expect(fakes.usage.records).toHaveLength(1);
});

it('someone in crisis, and a request our safety check blocks, never get a second model', async () => {
  const crisis = setup({ inputVerdict: { action: 'crisis', categories: ['S11'] }, routerTexts: ["I can't help with that."] });
  await readSse(await post(crisis.app, { messages: [u('test')] }));
  expect(crisis.fakes.router.calls).toBe(1);
  const blocked = setup({ inputVerdict: { action: 'block', categories: ['S4'] } });
  await readSse(await post(blocked.app, { messages: [u('test')] }));
  expect(blocked.fakes.router.calls).toBe(0);
});

it('crisis input: crisis event first with US 988, CRISIS prompt added, counters bumped', async () => {
  const { app, fakes } = setup({ inputVerdict: { action: 'crisis', categories: ['S11'] }, routerTexts: ['I hear you'] });
  const ev = await readSse(await post(app, { messages: [u('test')] }, { 'cf-ipcountry': 'US' }));
  expect(ev[0]).toMatchObject({ type: 'crisis', country: 'US', lines: expect.arrayContaining([expect.objectContaining({ phone: '988' })]) });
  expect(fakes.router.lastReq.messages.slice(0, 2).map((x) => x.content)).toEqual([BASE_SYSTEM_PROMPT, CRISIS_SYSTEM_PROMPT]);
  expect(fakes.safety.increments).toEqual(expect.arrayContaining(['S11', 'crisis_shown']));
  expect(ev.at(-1)?.type).toBe('done');
});

it('unknown country gets only Find A Helpline', async () => {
  const { app } = setup({ inputVerdict: { action: 'crisis', categories: ['S11'] }, routerTexts: ['ok'] });
  const ev = await readSse(await post(app, { messages: [u('test')] }, { 'cf-ipcountry': 'XX' }));
  expect(ev[0]).toEqual({ type: 'crisis', country: null, lines: [{ name: 'Find A Helpline', url: 'https://findahelpline.com' }] });
});

it('blocked input: abort policy, router never called', async () => {
  const { app, fakes } = setup({ inputVerdict: { action: 'block', categories: ['S9'] } });
  const ev = await readSse(await post(app, { messages: [u('x')] }));
  expect(ev).toEqual([{ type: 'abort', reason: 'policy' }, { type: 'done', inputTokens: 0, outputTokens: 0, remainingToday: 24 }]);
  expect(fakes.router.calls).toBe(0);
  expect(fakes.safety.increments).toEqual(['S9']);
  expect(fakes.usage.records[0].delta).toEqual({ messages: 1, inputTokens: 0, outputTokens: 0 });
});

it('allow categories are counted but pass through', async () => {
  const { app, fakes } = setup({ inputVerdict: { action: 'allow', categories: ['S1'] }, routerTexts: ['story'] });
  const ev = await readSse(await post(app, { messages: [u('war story')] }));
  expect(ev[0]).toEqual({ type: 'delta', text: 'story' });
  expect(fakes.safety.increments).toEqual(['S1']);
});

it('output flagged mid-stream: abort self_harm + crisis, upstream signal aborted', async () => {
  const { app, fakes } = setup({ routerTexts: ['a'.repeat(700), 'more'], outputVerdicts: [{ action: 'crisis', categories: ['S11'] }] });
  const ev = await readSse(await post(app, { messages: [u('story')] }));
  expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(['abort', 'crisis']));
  expect(ev.find((e) => e.type === 'abort')).toEqual({ type: 'abort', reason: 'self_harm' });
  expect(fakes.router.lastReq.signal.aborted).toBe(true);
  expect(fakes.safety.increments).toEqual(expect.arrayContaining(['S11', 'crisis_shown']));
});

it('output check runs on the reply so far with the conversation', async () => {
  const { app, fakes } = setup({ routerTexts: ['a'.repeat(650)] });
  await readSse(await post(app, { messages: [u('story')] }));
  expect(fakes.guard.checks[1]).toMatchObject({ roles: ['user', 'assistant'], lastContent: 'a'.repeat(650) });
});

it('final full-reply check catches a short flagged reply', async () => {
  const { app, fakes } = setup({ routerTexts: ['b'.repeat(100)], outputVerdicts: [{ action: 'block', categories: ['S12'] }] });
  const ev = await readSse(await post(app, { messages: [u('x')] }));
  const types = ev.map((e) => e.type);
  expect(types.indexOf('abort')).toBeGreaterThan(-1);
  expect(types.indexOf('abort')).toBeLessThan(types.indexOf('done'));
  expect(ev.find((e) => e.type === 'abort')).toEqual({ type: 'abort', reason: 'policy' });
  expect(fakes.guard.checks).toHaveLength(2);
});

it('guard unavailable: error safety_unavailable, quota released, router never called', async () => {
  const { app, fakes } = setup({ inputVerdict: 'unavailable' });
  const ev = await readSse(await post(app, { messages: [u('x')] }));
  expect(ev).toEqual([{ type: 'error', code: 'safety_unavailable' }]);
  expect(fakes.quota.state.released).toBe(1);
  expect(fakes.router.calls).toBe(0);
  expect(fakes.usage.records).toHaveLength(0);
});

it('provider fails before first token: error provider_failed and quota released', async () => {
  const { app, fakes } = setup({ router: { failBeforeFirstToken: true } });
  const ev = await readSse(await post(app, { messages: [u('x')] }));
  expect(ev).toEqual([{ type: 'error', code: 'provider_failed' }]);
  expect(fakes.quota.state.released).toBe(1);
});

it('provider fails after first token: delta, error provider_failed, usage still recorded', async () => {
  const { app, fakes } = setup({ routerTexts: ['partial'], router: { failAfterTexts: true } });
  const ev = await readSse(await post(app, { messages: [u('x')] }));
  expect(ev[0]).toEqual({ type: 'delta', text: 'partial' });
  expect(ev).toContainEqual({ type: 'error', code: 'provider_failed' });
  expect(ev.at(-1)?.type).toBe('done');
  expect(fakes.quota.state.released).toBe(0);
  expect(fakes.usage.records).toHaveLength(1);
  expect(fakes.usage.records[0].delta.outputTokens).toBe(2);
  expect(fakes.router.calls).toBe(1);
});

it('client disconnect aborts the upstream request and records usage so far', async () => {
  const { app, fakes } = setup({ routerTexts: [LONG_OPENING], router: { waitForAbortAfterTexts: true } });
  const controller = new AbortController();
  const res = await post(app, { messages: [u('x')] }, {}, controller.signal);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let seen = '';
  while (!seen.includes('event: delta')) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += decoder.decode(value);
  }
  controller.abort();
  await reader.cancel().catch(() => {});
  await vi.waitFor(() => expect(fakes.usage.records).toHaveLength(1));
  expect(fakes.router.lastReq.signal.aborted).toBe(true);
  expect(fakes.usage.records[0].delta.outputTokens).toBe(estimateTokens(LONG_OPENING));
});

it('no log line ever contains message text', async () => {
  const { app, logText } = setup({ routerTexts: ['CANARY-REPLY-4410'] });
  await readSse(await post(app, { messages: [u('CANARY-PROMPT-4410')] }));
  expect(logText()).toContain('/v1/chat');
  expect(logText()).not.toMatch(/CANARY-(PROMPT|REPLY)-4410/);
});

it('a database error while counting a flagged reply still removes it, shows hotlines, and does not crash', async () => {
  const safety = fakeSafety();
  safety.increment = async (_day, category) => {
    if (category === 'S11' || category === 'crisis_shown') throw new Error('connection terminated');
    safety.increments.push(category);
  };
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const { app, fakes } = setup({ safety, routerTexts: ['a'.repeat(700), 'more'], outputVerdicts: [{ action: 'crisis', categories: ['S11'] }] });
    const ev = await readSse(await post(app, { messages: [u('story')] }));
    await new Promise((r) => setTimeout(r, 20));
    expect(ev).toContainEqual({ type: 'abort', reason: 'self_harm' });
    expect(ev.map((e) => e.type)).toContain('crisis');
    expect(ev.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text)).toEqual(['a'.repeat(700)]);
    expect(ev.at(-1)?.type).toBe('done');
    expect(fakes.router.lastReq.signal.aborted).toBe(true);
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

it('guard down during an output check: stops upstream, error safety_unavailable, usage recorded', async () => {
  const { app, fakes } = setup({ routerTexts: ['a'.repeat(700), 'more'], outputVerdicts: ['unavailable'] });
  const ev = await readSse(await post(app, { messages: [u('story')] }));
  expect(ev.map((e) => e.type)).toEqual(['delta', 'error', 'done']);
  expect(ev[1]).toEqual({ type: 'error', code: 'safety_unavailable' });
  expect(fakes.router.lastReq.signal.aborted).toBe(true);
  expect(fakes.quota.state.released).toBe(0);
  expect(fakes.usage.records).toHaveLength(1);
});

it('a database error while recording usage still ends the stream with done', async () => {
  const usage = fakeUsage();
  usage.record = async () => { throw new Error('connection terminated'); };
  const app = makeTestApp({ usage, router: fakeRouter({ texts: ['hi'] }) });
  const ev = await readSse(await post(app, { messages: [u('x')] }));
  expect(ev.at(-1)).toMatchObject({ type: 'done', remainingToday: 24 });
});

const IMG = 'data:image/jpeg;base64,/9j/4AAQ';

it('a free user can pick GLM 5.3 Flash but not Kimi', async () => {
  const ok = setup({ plan: 'free', routerTexts: ['ok'] });
  await readSse(await post(ok.app, { messages: [u('hi')], model: 'glm-flash' }));
  expect(ok.fakes.router.lastReq.model).toBe('glm-flash');
  const no = setup({ plan: 'free' });
  expect((await post(no.app, { messages: [u('hi')], model: 'kimi' })).status).toBe(403);
});

it('images go to the vision model as parts, and the safety check sees them first', async () => {
  const { app, fakes } = setup({ routerTexts: ['A cat.'] });
  await readSse(await post(app, { messages: [{ role: 'user', content: 'what is this', images: [IMG] }] }));
  const parts = [{ type: 'text', text: 'what is this' }, { type: 'image_url', image_url: { url: IMG } }];
  expect(fakes.router.lastReq.vision).toBe(true);
  expect(fakes.router.lastReq.messages.at(-1)).toEqual({ role: 'user', content: parts });
  expect(fakes.guard.checks[0].last).toEqual(parts);
});

it('a picture with no words still goes through', async () => {
  const { app, fakes } = setup({ routerTexts: ['A dog.'] });
  await readSse(await post(app, { messages: [{ role: 'user', content: '', images: [IMG] }] }));
  expect(fakes.router.lastReq.messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'image_url', image_url: { url: IMG } }] });
});

it('text-only chats do not use the vision model', async () => {
  const { app, fakes } = setup({ routerTexts: ['ok'] });
  await readSse(await post(app, { messages: [u('hi')] }));
  expect(fakes.router.lastReq.vision).toBe(false);
  expect(fakes.router.lastReq.messages.at(-1)).toEqual({ role: 'user', content: 'hi' });
});
