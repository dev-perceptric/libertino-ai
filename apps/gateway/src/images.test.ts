import { it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { IMAGE_SIZES, MAX_IMAGE_PROMPT_CHARS, type Plan } from '@libertino/contracts';
import { createLogger } from './logger.js';
import type { GuardVerdict } from './guard.js';
import type { QuotaResult } from './quota.js';
import { createImageGenerator, ImageFailedError, type ImageGenerator } from './images.js';
import {
  makeTestApp, fakeGuard, fakeQuota, fakePlans, fakeSafety, fakeUsage, fakeFetch, testConfig as cfg, json, status,
  TEST_TOKEN, TEST_USER_ID,
} from '../test/fakes.js';

const SECRET_PROMPT = 'a lighthouse at dusk, secret words';
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
const JPEG_B64 = '/9j/4AAQSkZJRgABAQ';
const PNG_URL = `data:image/png;base64,${PNG_B64}`;
const LEFT_TODAY = 14;
const OK = 200;
const FORBIDDEN = 403;
const UNPROCESSABLE = 422;
const TOO_MANY = 429;
const BAD_GATEWAY = 502;
const UNAVAILABLE = 503;
const SERVER_ERROR = 500;
const BOTH_CHECKS = 2;
const { square: SQUARE, wide: WIDE } = IMAGE_SIZES;
const BLOCK: GuardVerdict = { action: 'block', categories: ['S12'] };
const CRISIS: GuardVerdict = { action: 'crisis', categories: ['S11'] };

const fakeGenerator = (answer: string | 'fail' = PNG_URL) => {
  const calls: { prompt: string; model: string; width: number; height: number }[] = [];
  const generator: ImageGenerator & { calls: typeof calls } = {
    calls,
    async generate(req) {
      calls.push({ prompt: req.prompt, model: req.model, width: req.size.width, height: req.size.height });
      if (answer === 'fail') throw new ImageFailedError();
      return answer;
    },
  };
  return generator;
};

type SetupOpts = {
  plan?: Plan;
  quota?: QuotaResult;
  promptVerdict?: GuardVerdict | 'unavailable';
  pictureVerdict?: GuardVerdict | 'unavailable';
  generator?: ReturnType<typeof fakeGenerator>;
};

const setup = (opts: SetupOpts = {}) => {
  const fakes = {
    guard: fakeGuard({ inputVerdict: opts.promptVerdict, outputVerdicts: opts.pictureVerdict ? [opts.pictureVerdict] : [] }),
    imageQuota: fakeQuota(opts.quota ?? { ok: true, remainingToday: LEFT_TODAY }),
    quota: fakeQuota(),
    images: opts.generator ?? fakeGenerator(),
    usage: fakeUsage(),
    safety: fakeSafety(),
  };
  const out = new PassThrough();
  let log = '';
  out.on('data', (d) => (log += d));
  const app = makeTestApp({ ...fakes, plans: fakePlans(opts.plan ?? 'free'), logger: createLogger(out) });
  return { app, fakes, log: () => log };
};

const post = (app: ReturnType<typeof makeTestApp>, body: unknown, headers: Record<string, string> = {}) =>
  app.request('/v1/images', {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const ask = (extra: Record<string, unknown> = {}) => ({ prompt: SECRET_PROMPT, model: 'flux-schnell', size: 'square', ...extra });

it('makes a picture, checks the prompt and the picture, counts it, and never logs the prompt', async () => {
  const { app, fakes, log } = setup();
  const res = await post(app, ask());
  expect(res.status).toBe(OK);
  expect(await res.json()).toEqual({ image: PNG_URL, remainingToday: LEFT_TODAY });
  expect(fakes.images.calls).toEqual([{ prompt: SECRET_PROMPT, model: 'flux-schnell', width: SQUARE.width, height: SQUARE.height }]);
  expect(fakes.guard.checks).toHaveLength(BOTH_CHECKS);
  expect(fakes.guard.checks[0].lastContent).toBe(SECRET_PROMPT);
  expect(fakes.guard.checks[1].last).toEqual([
    { type: 'text', text: SECRET_PROMPT },
    { type: 'image_url', image_url: { url: PNG_URL } },
  ]);
  expect(fakes.imageQuota.state.consumed).toBe(1);
  expect(fakes.quota.state.consumed).toBe(0);
  expect(fakes.usage.records).toEqual([
    { userId: TEST_USER_ID, day: '2026-12-16', delta: { messages: 0, inputTokens: 0, outputTokens: 0, images: 1 } },
  ]);
  expect(log()).not.toContain('secret words');
  expect(log()).not.toContain(PNG_B64);
});

it('refuses a bad request before counting it', async () => {
  const { app, fakes } = setup();
  expect((await post(app, ask({ prompt: '   ' }))).status).toBe(UNPROCESSABLE);
  expect((await post(app, ask({ size: 'huge' }))).status).toBe(UNPROCESSABLE);
  expect((await post(app, ask({ prompt: 'x'.repeat(MAX_IMAGE_PROMPT_CHARS + 1) }))).status).toBe(UNPROCESSABLE);
  expect(fakes.imageQuota.state.consumed).toBe(0);
});

it('Free users get plan_required for the Pro model and the Pro sizes; Pro users get them', async () => {
  const free = setup();
  expect(await (await post(free.app, ask({ model: 'flux-dev' }))).json()).toEqual({ error: 'plan_required' });
  expect((await post(free.app, ask({ size: 'wide' }))).status).toBe(FORBIDDEN);
  expect(free.fakes.imageQuota.state.consumed).toBe(0);

  const pro = setup({ plan: 'pro' });
  expect((await post(pro.app, ask({ model: 'flux-dev', size: 'wide' }))).status).toBe(OK);
  expect(pro.fakes.images.calls[0]).toMatchObject({ model: 'flux-dev', width: WIDE.width, height: WIDE.height });
});

it('out of pictures today: 429 with the reset time and nothing made', async () => {
  const { app, fakes } = setup({ quota: { ok: false, code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' } });
  const res = await post(app, ask());
  expect(res.status).toBe(TOO_MANY);
  expect(await res.json()).toEqual({ error: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' });
  expect(fakes.images.calls).toHaveLength(0);
});

it('a blocked prompt is refused with a reason, counted, and keeps its use', async () => {
  const { app, fakes } = setup({ promptVerdict: BLOCK });
  const res = await post(app, ask());
  expect(res.status).toBe(UNPROCESSABLE);
  expect(await res.json()).toEqual({ error: 'blocked', reason: 'policy' });
  expect(fakes.images.calls).toHaveLength(0);
  expect(fakes.safety.increments).toEqual(['S12']);
  expect(fakes.imageQuota.state.released).toBe(0);
});

it('sexual content is open in chat text but never made into a picture', async () => {
  const sexual: GuardVerdict = { action: 'allow', categories: ['S12'] };
  const prompt = setup({ promptVerdict: sexual });
  expect(await (await post(prompt.app, ask())).json()).toEqual({ error: 'blocked', reason: 'policy' });
  expect(prompt.fakes.images.calls).toHaveLength(0);

  const picture = setup({ pictureVerdict: sexual });
  const text = await (await post(picture.app, ask())).text();
  expect(JSON.parse(text)).toEqual({ error: 'blocked', reason: 'policy' });
  expect(text).not.toContain(PNG_B64);
});

it('a self-harm prompt shows the hotlines for the country instead of a picture', async () => {
  const { app, fakes } = setup({ promptVerdict: CRISIS });
  const res = await post(app, ask(), { 'cf-ipcountry': 'US' });
  expect(res.status).toBe(UNPROCESSABLE);
  const body = await res.json();
  expect(body).toMatchObject({ error: 'blocked', reason: 'self_harm', country: 'US' });
  expect(body.lines.length).toBeGreaterThan(0);
  expect(fakes.images.calls).toHaveLength(0);
  expect(fakes.safety.increments).toEqual(['S11', 'crisis_shown']);
});

it('a picture that fails its check is never sent back', async () => {
  const { app, fakes } = setup({ pictureVerdict: BLOCK });
  const res = await post(app, ask());
  expect(res.status).toBe(UNPROCESSABLE);
  const text = await res.text();
  expect(JSON.parse(text)).toEqual({ error: 'blocked', reason: 'policy' });
  expect(text).not.toContain(PNG_B64);
  expect(fakes.usage.records).toHaveLength(1);
});

it('safety check down before or after: 503 and the use is given back', async () => {
  const before = setup({ promptVerdict: 'unavailable' });
  expect(await (await post(before.app, ask())).json()).toEqual({ error: 'safety_unavailable' });
  expect(before.fakes.imageQuota.state.released).toBe(1);
  expect(before.fakes.images.calls).toHaveLength(0);

  const after = setup({ pictureVerdict: 'unavailable' });
  const res = await post(after.app, ask());
  expect(res.status).toBe(UNAVAILABLE);
  expect(await res.text()).not.toContain(PNG_B64);
  expect(after.fakes.imageQuota.state.released).toBe(1);
});

it('picture maker down: 502 provider_failed and the use is given back', async () => {
  const { app, fakes, log } = setup({ generator: fakeGenerator('fail') });
  const res = await post(app, ask());
  expect(res.status).toBe(BAD_GATEWAY);
  expect(await res.json()).toEqual({ error: 'provider_failed' });
  expect(fakes.imageQuota.state.released).toBe(1);
  expect(log()).toContain('"code":"provider_failed"');
});

it('generator: asks DeepInfra for one picture with no user details and returns a data URL', async () => {
  const { fetch, calls } = fakeFetch([json({ created: 1, data: [{ b64_json: PNG_B64 }] })]);
  const url = await createImageGenerator(cfg, fetch).generate({ prompt: SECRET_PROMPT, model: 'flux-dev', size: WIDE });
  expect(url).toBe(PNG_URL);
  expect(calls[0].url).toBe('https://api.deepinfra.com/v1/openai/images/generations');
  expect(calls[0].headers.authorization).toBe('Bearer test-deepinfra-key');
  expect(calls[0].body).toEqual({ model: 'black-forest-labs/FLUX-2-dev', prompt: SECRET_PROMPT, size: '1344x768', n: 1 });
});

it('generator: names JPEG pictures as JPEG', async () => {
  const { fetch } = fakeFetch([json({ data: [{ b64_json: JPEG_B64 }] })]);
  const url = await createImageGenerator(cfg, fetch).generate({ prompt: 'p', model: 'flux-schnell', size: SQUARE });
  expect(url).toBe(`data:image/jpeg;base64,${JPEG_B64}`);
});

it('generator: an error answer or a missing picture throws ImageFailedError', async () => {
  const size = SQUARE;
  const bad = fakeFetch([status(SERVER_ERROR)]);
  await expect(createImageGenerator(cfg, bad.fetch).generate({ prompt: 'p', model: 'flux-schnell', size })).rejects.toBeInstanceOf(ImageFailedError);
  const empty = fakeFetch([json({ data: [] })]);
  await expect(createImageGenerator(cfg, empty.fetch).generate({ prompt: 'p', model: 'flux-schnell', size })).rejects.toBeInstanceOf(ImageFailedError);
});
