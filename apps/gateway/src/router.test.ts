import { it, expect, vi } from 'vitest';
import { createModelRouter, ProviderFailedError } from './router.js';
import { testConfig as cfg, fakeFetch, sse, sseThenBreak, status, hang, collect, req } from '../test/fakes.js';

it('streams text then usage from DeepInfra with exact body and headers', async () => {
  const { fetch, calls } = fakeFetch([sse(['Hel', 'lo'], { prompt_tokens: 7, completion_tokens: 2 })]);
  const out = await collect(createModelRouter(cfg, fetch).stream({ model: 'fast', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1500, signal: new AbortController().signal }));
  expect(out).toEqual([{ type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' }, { type: 'usage', inputTokens: 7, outputTokens: 2 }]);
  expect(calls[0].url).toBe('https://api.deepinfra.com/v1/openai/chat/completions');
  expect(Object.keys(calls[0].headers).map((h) => h.toLowerCase()).sort()).toEqual(['authorization', 'content-type']);
  expect(calls[0].headers.authorization).toBe('Bearer test-deepinfra-key');
  expect(calls[0].body).toEqual({ model: 'deepseek-ai/DeepSeek-V4-Flash-0731', messages: [{ role: 'user', content: 'hi' }], stream: true, max_tokens: 1500, temperature: 0.6, top_p: 0.9, stream_options: { include_usage: true } });
  expect(calls[0].body).not.toHaveProperty('user');
});

it('smart tier uses the smart model', async () => {
  const { fetch, calls } = fakeFetch([sse(['x'])]);
  await collect(createModelRouter(cfg, fetch).stream(req('smart')));
  expect(calls[0].body.model).toBe('deepseek-ai/DeepSeek-V4-Pro');
});

it('falls back to OpenRouter with ZDR prefs on 503 before first token', async () => {
  const { fetch, calls } = fakeFetch([status(503), sse(['ok'])]);
  const out = await collect(createModelRouter(cfg, fetch).stream(req('fast')));
  expect(out[0]).toEqual({ type: 'text', text: 'ok' });
  expect(calls[1].url).toBe('https://openrouter.ai/api/v1/chat/completions');
  expect(calls[1].body.provider).toEqual({ data_collection: 'deny', zdr: true });
  expect(calls[1].body.model).toBe('openrouter/fast');
  expect(calls[1].headers.authorization).toBe('Bearer test-openrouter-key');
  expect(Object.keys(calls[1].headers).sort()).toEqual(['authorization', 'content-type']);
});

it('falls back on a network error before first token', async () => {
  const { fetch, calls } = fakeFetch([() => { throw new TypeError('fetch failed'); }, sse(['ok'])]);
  await collect(createModelRouter(cfg, fetch).stream(req('fast')));
  expect(calls).toHaveLength(2);
});

it('throws ProviderFailedError(afterFirstToken) and does not fall back mid-stream', async () => {
  const { fetch, calls } = fakeFetch([sseThenBreak(['part'])]);
  await expect(collect(createModelRouter(cfg, fetch).stream(req('fast')))).rejects.toMatchObject({ afterFirstToken: true });
  expect(calls).toHaveLength(1);
});

it('throws ProviderFailedError(before first token) when every provider fails', async () => {
  const { fetch } = fakeFetch([status(500), status(502)]);
  const err = await collect(createModelRouter(cfg, fetch).stream(req('fast'))).catch((e) => e);
  expect(err).toBeInstanceOf(ProviderFailedError);
  expect(err.afterFirstToken).toBe(false);
});

it('without OpenRouter, a DeepInfra failure ends the turn with one call', async () => {
  const { fetch, calls } = fakeFetch([status(503), sse(['never'])]);
  const err = await collect(createModelRouter({ ...cfg, openrouter: null }, fetch).stream(req('fast'))).catch((e) => e);
  expect(err).toBeInstanceOf(ProviderFailedError);
  expect(err.afterFirstToken).toBe(false);
  expect(calls).toHaveLength(1);
});

it('a busy model (429) is tried once more before giving up', async () => {
  const { fetch, calls } = fakeFetch([status(429), sse(['ok'])]);
  const out = await collect(createModelRouter({ ...cfg, openrouter: null }, fetch).stream(req('kimi')));
  expect(out[0]).toEqual({ type: 'text', text: 'ok' });
  expect(calls.map((c) => c.body.model)).toEqual(['moonshotai/Kimi-K3.1-Pro', 'moonshotai/Kimi-K3.1-Pro']);
});

it('a model still busy after the retry ends the turn', async () => {
  const { fetch, calls } = fakeFetch([status(429), status(429), sse(['never'])]);
  const err = await collect(createModelRouter({ ...cfg, openrouter: null }, fetch).stream(req('fast'))).catch((e) => e);
  expect(err).toBeInstanceOf(ProviderFailedError);
  expect(calls).toHaveLength(2);
});

it('estimates usage when provider omits it', async () => {
  const { fetch } = fakeFetch([sse(['abcd'])]);
  const out = await collect(createModelRouter(cfg, fetch).stream(req('fast')));
  expect(out.at(-1)).toEqual({ type: 'usage', inputTokens: 1, outputTokens: 1 });
});

it('falls back when no first byte arrives within 30s', async () => {
  vi.useFakeTimers();
  try {
    const { fetch, calls } = fakeFetch([hang(), sse(['late'])]);
    const run = collect(createModelRouter(cfg, fetch).stream(req('fast')));
    await vi.advanceTimersByTimeAsync(30_001);
    expect((await run)[0]).toEqual({ type: 'text', text: 'late' });
    expect(calls).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it('caller abort cancels the upstream fetch and does not fall back', async () => {
  const controller = new AbortController();
  const { fetch, calls } = fakeFetch([hang(), sse(['never'])]);
  const run = collect(createModelRouter(cfg, fetch).stream(req('fast', controller.signal)));
  controller.abort();
  await expect(run).rejects.toThrow();
  expect(calls).toHaveLength(1);
  expect(calls[0].signal?.aborted).toBe(true);
});

it('each picked model goes to its own DeepInfra model; the backup gets the fast fallback', async () => {
  const { fetch, calls } = fakeFetch([status(503), sse(['ok'])]);
  await collect(createModelRouter(cfg, fetch).stream(req('glm')));
  expect(calls[0].body.model).toBe('zai-org/GLM-5.3');
  expect(calls[1].body.model).toBe('openrouter/fast');
});

it('a request with images goes only to the vision model, with the image parts as sent', async () => {
  const { fetch, calls } = fakeFetch([status(503)]);
  const parts = [{ type: 'text' as const, text: 'what is this' }, { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AAAA' } }];
  const err = await collect(createModelRouter(cfg, fetch).stream({ ...req('fast'), vision: true, messages: [{ role: 'user', content: parts }] })).catch((e) => e);
  expect(err).toBeInstanceOf(ProviderFailedError);
  expect(calls).toHaveLength(1);
  expect(calls[0].body.model).toBe('Qwen/Qwen3-VL-235B-A22B-Instruct');
  expect(calls[0].body.messages[0].content).toEqual(parts);
});
