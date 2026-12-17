import type { Context, Handler } from 'hono';
import {
  IMAGE_LIMITS,
  IMAGE_MODELS,
  IMAGE_SIZES,
  ImageRequestSchema,
  PICTURE_BLOCKED,
  hotlinesFor,
  type ImageBlocked,
  type ImageModelId,
  type ImageSizeInfo,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';
import type { Config } from './config.js';
import { countryFrom } from './country.js';
import { GuardUnavailableError, type GuardVerdict } from './guard.js';
import type { ProviderMessage } from './router.js';

// Pictures from a prompt through FLUX on DeepInfra. The prompt is checked before the picture is made and the
// picture is checked before it is sent back. Neither is stored or logged: the picture lives only in the browser.

export type ImageJob = { prompt: string; model: ImageModelId; size: ImageSizeInfo };
export type ImageGenerator = { generate(job: ImageJob): Promise<string> };

export class ImageFailedError extends Error {
  constructor(cause?: unknown) {
    super('image generation failed', { cause });
    this.name = 'ImageFailedError';
  }
}

const IMAGES_URL = 'https://api.deepinfra.com/v1/openai/images/generations';
const IMAGE_TIMEOUT_MS = 90_000;

// The first bytes of the base64 text say what kind of picture it is.
const MIME_BY_START: [string, string][] = [
  ['/9j/', 'image/jpeg'],
  ['UklGR', 'image/webp'],
  ['iVBOR', 'image/png'],
];
const mimeOf = (b64: string): string => MIME_BY_START.find(([start]) => b64.startsWith(start))?.[1] ?? 'image/png';

export const createImageGenerator = (config: Config, fetchImpl: typeof fetch = fetch): ImageGenerator => ({
  async generate({ prompt, model, size }) {
    try {
      const response = await fetchImpl(IMAGES_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.deepinfraApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: IMAGE_MODELS[model].provider, prompt, size: `${size.width}x${size.height}`, n: 1 }),
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`image maker answered ${response.status}`);
      const data = (await response.json()) as { data?: { b64_json?: unknown }[] };
      const b64 = data.data?.[0]?.b64_json;
      if (typeof b64 !== 'string' || b64.length === 0) throw new Error('no picture in answer');
      return `data:${mimeOf(b64)};base64,${b64}`;
    } catch (error) {
      throw new ImageFailedError(error);
    }
  },
});

const HTTP_FORBIDDEN = 403;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY = 429;
const HTTP_BAD_GATEWAY = 502;
const HTTP_UNAVAILABLE = 503;

const ISO_DAY_LENGTH = 10;
const utcDay = (d: Date): string => d.toISOString().slice(0, ISO_DAY_LENGTH);

const readBody = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
};

class Refused extends Error {
  constructor(readonly verdict: GuardVerdict) {
    super('refused by the safety check');
  }
}

export const createImagesRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ImageRequestSchema.safeParse(await readBody(c));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP_UNPROCESSABLE);
  const { prompt, model, size } = parsed.data;

  const userId = c.get('userId');
  const plan = await deps.plans.getPlan(userId);
  const limits = IMAGE_LIMITS[plan];
  if (!limits.models.includes(model) || !limits.sizes.includes(size)) return c.json({ error: 'plan_required' }, HTTP_FORBIDDEN);

  const gate = await deps.imageQuota.consume(userId, plan);
  if (!gate.ok) return c.json({ error: gate.code, resetAt: gate.resetAt }, HTTP_TOO_MANY);

  const day = utcDay(deps.now());
  const country = countryFrom(c.req.header('cf-ipcountry'));

  // Counters are best-effort: a database blip must never stop a block or hide the hotlines.
  const count = async (category: Parameters<AppDeps['safety']['increment']>[1]) => {
    try {
      await deps.safety.increment(day, category);
    } catch {
      deps.logger.error({ msg: 'safety counter', code: 'count_failed' });
    }
  };

  const refuse = async (verdict: GuardVerdict) => {
    await verdict.categories.reduce((done, category) => done.then(() => count(category)), Promise.resolve());
    if (verdict.action === 'crisis') {
      await count('crisis_shown');
      const body: ImageBlocked = { error: 'blocked', reason: 'self_harm', country, lines: hotlinesFor(country) };
      return c.json(body, HTTP_UNPROCESSABLE);
    }
    const body: ImageBlocked = { error: 'blocked', reason: 'policy' };
    return c.json(body, HTTP_UNPROCESSABLE);
  };

  const check = async (content: ProviderMessage['content']) => {
    const verdict = await deps.guard.check([{ role: 'user', content }]);
    // Chat allows some categories that pictures never do.
    const pictureBlocked = verdict.categories.some((category) => PICTURE_BLOCKED.includes(category));
    if (pictureBlocked && verdict.action !== 'crisis') throw new Refused({ ...verdict, action: 'block' });
    if (verdict.action !== 'allow') throw new Refused(verdict);
  };

  const recordUse = async () => {
    try {
      await deps.usage.record(userId, day, { messages: 0, inputTokens: 0, outputTokens: 0, images: 1 });
    } catch {
      deps.logger.error({ msg: 'usage', code: 'usage_failed' });
    }
  };

  let made = false;
  try {
    await check(prompt);
    const image = await deps.images.generate({ prompt, model, size: IMAGE_SIZES[size] });
    made = true;
    await recordUse();
    await check([{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }]);
    return c.json({ image, remainingToday: gate.remainingToday });
  } catch (error) {
    if (error instanceof Refused) return refuse(error.verdict);
    await deps.imageQuota.release(userId);
    if (error instanceof GuardUnavailableError) {
      deps.logger.error({ msg: made ? 'picture check' : 'prompt check', code: 'safety_unavailable' });
      return c.json({ error: 'safety_unavailable' }, HTTP_UNAVAILABLE);
    }
    deps.logger.error({ msg: 'images', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
};
