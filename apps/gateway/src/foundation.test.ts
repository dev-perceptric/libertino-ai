import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { countryFrom } from './country.js';
import { makeTestApp } from '../test/fakes.js';

const base = { DATABASE_URL: 'x', REDIS_URL: 'x', CLERK_ISSUER: 'https://clerk.test', DEEPINFRA_API_KEY: 'x', OPENROUTER_API_KEY: 'x', FALLBACK_MODEL_FAST: 'a', FALLBACK_MODEL_SMART: 'b' };

it('config applies defaults and names missing vars', () => {
  const c = loadConfig(base);
  expect(c.modelFast).toBe('deepseek-ai/DeepSeek-V4-Flash-0731');
  expect(c.guardModel).toBe('meta-llama/Llama-Guard-4-12B');
  expect(c.outputCheckChars).toBe(600);
  expect(() => loadConfig({ ...base, DEEPINFRA_API_KEY: undefined })).toThrow(/DEEPINFRA_API_KEY/);
});

it('config reads the Clerk issuer and names it when missing', () => {
  expect(loadConfig(base).clerkIssuer).toBe('https://clerk.test');
  expect(() => loadConfig({ ...base, CLERK_ISSUER: undefined })).toThrow(/CLERK_ISSUER/);
  expect(() => loadConfig({ ...base, CLERK_ISSUER: 'not a url' })).toThrow(/CLERK_ISSUER/);
});

it('config runs on DeepInfra alone when OpenRouter is not set', () => {
  const c = loadConfig({ ...base, OPENROUTER_API_KEY: '', FALLBACK_MODEL_FAST: undefined, FALLBACK_MODEL_SMART: undefined });
  expect(c.openrouter).toBeNull();
});

it('config reads the OpenRouter backup when its key is set', () => {
  expect(loadConfig(base).openrouter).toEqual({ apiKey: 'x', modelFast: 'a', modelSmart: 'b' });
});

it('config names the missing backup models when only the OpenRouter key is set', () => {
  expect(() => loadConfig({ ...base, FALLBACK_MODEL_FAST: undefined, FALLBACK_MODEL_SMART: undefined })).toThrow(/FALLBACK_MODEL_FAST, FALLBACK_MODEL_SMART/);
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

describe('request log', () => {
  it('logs method, path, status and ms only', async () => {
    const out = new PassThrough(); let text = '';
    out.on('data', (d) => (text += d));
    await makeTestApp({ logger: createLogger(out) }).request('/healthz?token=CANARY-QS-1', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    await new Promise((r) => setImmediate(r));
    const line = JSON.parse(text.trim().split('\n').at(-1)!);
    expect(line).toMatchObject({ method: 'GET', path: '/healthz', status: 200 });
    expect(text).not.toContain('CANARY-QS-1');
    expect(text).not.toContain('203.0.113.9');
  });
});

it('config maps every model choice to a DeepInfra model, and has vision and voice models', () => {
  const c = loadConfig(base);
  expect(c.models).toEqual({
    open: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506',
    fast: 'deepseek-ai/DeepSeek-V4-Flash-0731',
    'glm-flash': 'zai-org/GLM-5.3-Flash',
    'gpt-oss': 'openai/gpt-oss-120b',
    smart: 'deepseek-ai/DeepSeek-V4-Pro',
    glm: 'zai-org/GLM-5.3',
    kimi: 'moonshotai/Kimi-K3.1-Pro',
  });
  expect(c.visionModel).toBe('Qwen/Qwen3-VL-235B-A22B-Instruct');
  expect(c.transcribeModel).toBe('openai/whisper-large-v3-turbo');
  expect(loadConfig({ ...base, MODEL_FAST: 'my/fast' }).models.fast).toBe('my/fast');
});

it('scribe logins stay off until BETTER_AUTH_SECRET is set, and need a long secret', () => {
  expect(loadConfig(base).scribe).toBeNull();
  const longSecret = 'a'.repeat(64);
  expect(loadConfig({ ...base, BETTER_AUTH_SECRET: longSecret }).scribe).toEqual({ authSecret: longSecret, resendApiKey: null });
  expect(loadConfig({ ...base, BETTER_AUTH_SECRET: longSecret, RESEND_API_KEY: 're_x' }).scribe?.resendApiKey).toBe('re_x');
  expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: 'short' })).toThrow(/BETTER_AUTH_SECRET/);
});
