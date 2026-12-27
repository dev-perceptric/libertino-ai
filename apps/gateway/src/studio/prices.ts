// What one creation costs OpenRouter's side, in dollars, worked out before it is made. Every rule here leans high when
// a price list is unclear, because the person is charged this and not the final bill. Null means the price can't be
// worked out, and then the model isn't offered.

export type ImagePrice = { billable: string; unit: string; cost_usd: number; variant?: string };

// "1K" is about one megapixel.
const EDGE: Record<string, number> = { '512': 512, '768': 768, '1K': 1024, '1.5K': 1536, '2K': 2048, '2.5K': 2560, '3.5K': 3584, '4K': 4096, '8K': 8192 };
const MEGA = 1_000_000;
const megapixels = (resolution: string): number => ((EDGE[resolution] ?? EDGE['1K']) ** 2) / MEGA;

// Tokens in one finished picture. Google and OpenAI publish theirs; other makers follow the usual 4175 at 1K.
const GOOGLE_TOKENS: Record<string, number> = { '512': 747, '768': 1120, '1K': 1120, '2K': 1680, '4K': 3780, '8K': 11340 };
// The models before Nano Banana 2.1 use fewer for a 4K picture.
const GOOGLE_OLDER_4K = 2520;
const GOOGLE_OLDER = /^google\/gemini-[23][.-]/;
const OPENAI_TOKENS: Record<string, number> = { low: 420, medium: 2400, high: 8300, xhigh: 16600, max: 33200 };
const USUAL_TOKENS = 4175;
const TOKENS_PER_REFERENCE = 1500;
const TOKENS_PER_PROMPT = 1500;

export type ImageAsk = { model: string; resolution: string; quality: string | null; references: number };

const imageTokens = ({ model, resolution, quality }: ImageAsk): number => {
  if (GOOGLE_OLDER.test(model) && resolution === '4K') return GOOGLE_OLDER_4K;
  if (model.startsWith('google/')) return GOOGLE_TOKENS[resolution] ?? GOOGLE_TOKENS['8K'];
  if (model.startsWith('openai/')) return OPENAI_TOKENS[quality ?? 'high'] ?? OPENAI_TOKENS.max;
  return USUAL_TOKENS * Math.max(1, megapixels(resolution) / megapixels('1K'));
};

const HIGH_RESOLUTION: Record<string, string> = { '1.5K': 'high_resolution', '2K': 'high_resolution', '2.5K': 'ultra_high_resolution', '3.5K': 'ultra_high_resolution', '4K': 'ultra_high_resolution' };

// The line of the price list that fits this picture. Falls back to the dearest line, never the cheapest.
const outputLine = (lines: ImagePrice[], ask: ImageAsk): ImagePrice | undefined => {
  const named = (variant: string | undefined) => lines.find((line) => line.variant === variant);
  const size = ask.resolution.toLowerCase();
  const exact = named(`${ask.quality}_${size}`) ?? named(size) ?? named(HIGH_RESOLUTION[ask.resolution] ?? 'none');
  if (exact) return exact;
  if (ask.references > 0 && named('style_references')) return named('style_references');
  if (lines.every((line) => !/^(\w+_)?[\d.]+k$/.test(line.variant ?? '')) || size === '1k') {
    const plain = named(undefined);
    if (plain) return plain;
  }
  return [...lines].sort((a, b) => b.cost_usd - a.cost_usd)[0];
};

export const imageCost = (prices: ImagePrice[], ask: ImageAsk): number | null => {
  const outputs = prices.filter((p) => p.billable === 'output_image' && p.unit !== 'request');
  const flat = outputLine(outputs.filter((p) => p.unit === 'image'), ask);
  const byToken = outputs.find((p) => p.unit === 'token');
  const byPixel = outputs.find((p) => p.unit === 'megapixel');
  if (!flat && !byToken && !byPixel) return null;
  const output = (flat?.cost_usd ?? 0) + (byToken ? byToken.cost_usd * imageTokens(ask) : 0) + (byPixel ? byPixel.cost_usd * Math.max(1, Math.ceil(megapixels(ask.resolution))) : 0);
  const surcharge = prices.filter((p) => p.unit === 'request' && p.billable === 'output_image').reduce((sum, p) => sum + p.cost_usd, 0);
  const words = prices.filter((p) => p.billable === 'input_text' && p.unit === 'token').reduce((sum, p) => sum + p.cost_usd * TOKENS_PER_PROMPT, 0);
  // A reference picture can be priced per picture, per megapixel, per token or per request.
  const each = { image: 1, megapixel: Math.ceil(megapixels('2K')), token: TOKENS_PER_REFERENCE, request: 1 } as Record<string, number>;
  const references = Math.max(0, ...prices.filter((p) => p.billable.startsWith('input_') && !['input_text', 'input_font'].includes(p.billable)).map((p) => p.cost_usd * (each[p.unit] ?? 1)));
  return output + surcharge + words + references * ask.references;
};

// ---- Video ----

export type VideoAsk = {
  resolution: string | null;
  seconds: number;
  audio: boolean;
  images: number;
  // How many of those pictures are references and not a first or last frame.
  references?: number;
  // Seconds of source video that go in, for edits and references. Zero when none.
  inputSeconds: number;
};

// Pixels of one frame, used by models that charge per video token (one token is 1024 pixels at 24 frames a second).
const FRAME: Record<string, number> = { '360p': 640 * 360, '480p': 864 * 496, '720p': 1280 * 720, '768p': 1366 * 768, '1080p': 1920 * 1088, '2k': 2560 * 1440, '4k': 3840 * 2160 };
const TOKEN_PIXELS = 1024;
const TOKEN_FPS = 24;
const CENTS = 100;
const LONG_VIDEO_SECONDS = 15;

const NOT_A_RATE = /input_seconds|input_video|minimum|image|hdr|megapixel|video_tokens/;
const RESOLUTION = /_(360p|480p|720p|768p|1080p|2k|4k)(?=_|$)/;

type Rate = { key: string; perSecond: number };

const secondRates = (skus: Record<string, string>): Rate[] =>
  Object.entries(skus)
    .filter(([key]) => /second/.test(key) && !NOT_A_RATE.test(key))
    .map(([key, value]) => ({ key, perSecond: Number(value) / (key.startsWith('cents_') ? CENTS : 1) }));

// Keeps the rates that match a trait, or all of them when no rate mentions it.
const prefer = <T>(items: T[], matches: (item: T) => boolean): T[] => {
  const kept = items.filter(matches);
  return kept.length > 0 ? kept : items;
};

const pickRate = (rates: Rate[], ask: VideoAsk): number | null => {
  const size = ask.resolution?.toLowerCase();
  const withInput = ask.inputSeconds > 0 || ask.images > 0;
  const inputRate = /reference|continuation/;
  let kept = prefer(rates, (r) => (size ? RESOLUTION.exec(r.key)?.[1] === size : false));
  if (kept.length === rates.length) kept = prefer(kept, (r) => !RESOLUTION.test(r.key));
  kept = prefer(kept, (r) => (ask.audio ? !r.key.includes('without_audio') : !r.key.includes('with_audio')));
  kept = prefer(kept, (r) => inputRate.test(r.key) === withInput);
  kept = prefer(kept, (r) => r.key.startsWith('long_') === ask.seconds > LONG_VIDEO_SECONDS);
  return kept.length > 0 ? Math.max(...kept.map((r) => r.perSecond)) : null;
};

const number = (value: string | undefined): number => (value === undefined ? 0 : Number(value));

export const videoTokens = (resolution: string | null, seconds: number): number =>
  ((FRAME[resolution?.toLowerCase() ?? '720p'] ?? FRAME['4k']) * TOKEN_FPS * seconds) / TOKEN_PIXELS;

export const videoCost = (skus: Record<string, string>, ask: VideoAsk): number | null => {
  const size = ask.resolution?.toLowerCase() ?? '720p';
  const pictures = ask.images * Math.max(number(skus.cents_per_image_input) / CENTS, number(skus.reference_input_images), number(skus.reference_images));
  if (skus.video_tokens) {
    const base = [`video_tokens_${size}`, 'video_tokens'].find((key) => skus[key]) as string;
    // Source video lowers the rate but its seconds count too.
    const withInput = skus[`${base}_with_video_input`] ?? skus[base];
    const rate = Number(ask.inputSeconds > 0 ? withInput : skus[base]);
    return rate * videoTokens(size, ask.seconds + ask.inputSeconds) + pictures;
  }
  // Upscalers charge for the pixels of the finished video.
  const perMegapixel = Object.entries(skus).filter(([key]) => key.includes('megapixel_second')).map(([, value]) => Number(value) / CENTS);
  if (perMegapixel.length > 0) return Math.max(...perMegapixel) * (FRAME[size] / MEGA) * ask.seconds;
  const rate = pickRate(secondRates(skus), ask);
  if (rate === null) return null;
  const input = Math.max(number(skus[`input_video_seconds_${size}`]), number(skus.video_input_seconds)) * ask.inputSeconds;
  return Math.max(rate * ask.seconds + input + pictures, number(skus.minimum_cents_per_generation) / CENTS);
};

// ---- Voice, songs and listening ----

export type TextPrice = { prompt?: string; completion?: string; request?: string };

const DENSE_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g;
const LETTERS_PER_SECOND = 11;
const DENSE_PER_SECOND = 3.5;
const AUDIO_TOKENS_PER_SECOND = 32;
// Completion prices at or above this are for a second of sound, not for a token.
const PER_SECOND_FROM = 0.0005;

// Roughly how long a text takes to read aloud. Chinese, Japanese and Korean say more per character.
export const spokenSeconds = (text: string): number => {
  const dense = text.match(DENSE_SCRIPT)?.length ?? 0;
  return Math.ceil(dense / DENSE_PER_SECOND + ([...text].length - dense) / LETTERS_PER_SECOND);
};

export const voiceCost = (price: TextPrice, text: string): number | null => {
  if (price.prompt === undefined) return null;
  const sound = Number(price.completion ?? 0) * (Number(price.completion ?? 0) >= PER_SECOND_FROM ? 1 : AUDIO_TOKENS_PER_SECOND);
  return Number(price.prompt) * [...text].length + sound * spokenSeconds(text);
};

export const songCost = (price: TextPrice): number | null => (Number(price.request) > 0 ? Number(price.request) : null);

const PER_HOUR_FROM = 0.01;
const SECONDS_PER_HOUR = 3600;
const WORD_TOKENS_PER_SECOND = 8;

// Listening models charge per second, per hour, or per token of sound and text.
export const listenCost = (price: TextPrice, seconds: number): number | null => {
  if (price.prompt === undefined) return null;
  const [prompt, completion] = [Number(price.prompt), Number(price.completion ?? 0)];
  if (completion > 0) return seconds * (AUDIO_TOKENS_PER_SECOND * prompt + WORD_TOKENS_PER_SECOND * completion);
  return seconds * (prompt >= PER_HOUR_FROM ? prompt / SECONDS_PER_HOUR : prompt);
};
