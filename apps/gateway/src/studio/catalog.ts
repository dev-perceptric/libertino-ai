import { imageCost, listenCost, songCost, videoCost, voiceCost, type ImageAsk, type ImagePrice, type TextPrice, type VideoAsk } from './prices.js';

// Every model the studio offers, read live from OpenRouter so a new model shows up without a release. A model whose
// price can't be worked out is left out. Models from elsewhere are passed in as `more`.

export type ModelKind = 'image' | 'video' | 'voice' | 'song' | 'listen';

type Base = { id: string; name: string; maker: string; about: string; created: number; keepsNothing: boolean };
export type ImageModel = Base & {
  kind: 'image'; resolutions: string[]; aspects: string[]; qualities: string[]; maxReferences: number; needsPicture: boolean; transparent: boolean;
  cost: (ask: ImageAsk) => number | null;
};
export type VideoModel = Base & {
  kind: 'video'; resolutions: string[]; aspects: string[]; seconds: number[]; frames: string[]; tasks: string[]; audio: boolean;
  takes: string[]; needs: string[]; upscales: boolean;
  // Set when a video can start or end on a picture, or follow references, but not both.
  oneWay?: true;
  cost: (ask: VideoAsk) => number | null;
};
export type VoiceModel = Base & { kind: 'voice'; voices: string[]; cost: (text: string) => number | null };
export type SongModel = Base & { kind: 'song'; cost: () => number | null };
export type ListenModel = Base & { kind: 'listen'; cost: (seconds: number) => number | null };
export type StudioModel = ImageModel | VideoModel | VoiceModel | SongModel | ListenModel;

export type Catalog = { all(): Promise<StudioModel[]> };

export class CatalogUnavailableError extends Error {}

const API = 'https://openrouter.ai/api/v1';
const FRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const TIMEOUT_MS = 20_000;
const AT_ONCE = 8;
const ABOUT_CHARS = 220;

/* eslint-disable @typescript-eslint/no-explicit-any -- OpenRouter's lists are read field by field below. */
type Raw = Record<string, any>;

const values = (parameter: Raw | undefined): string[] => (Array.isArray(parameter?.values) ? parameter.values.map(String) : []);
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

const base = (m: Raw, keeps: Set<string>): Base => {
  const [maker, ...rest] = String(m.name ?? m.id).split(': ');
  return {
    id: String(m.id),
    name: rest.length > 0 ? rest.join(': ') : maker,
    maker: rest.length > 0 ? maker : String(m.id).split('/')[0],
    about: String(m.description ?? '').slice(0, ABOUT_CHARS),
    created: Number(m.created ?? 0),
    keepsNothing: keeps.has(String(m.id)),
  };
};

const dearest = (costs: (number | null)[]): number | null => {
  const known = costs.filter((cost): cost is number => cost !== null);
  return known.length > 0 ? Math.max(...known) : null;
};

export const toImageModel = (m: Raw, endpoints: Raw[], keeps: Set<string>): ImageModel => {
  const p: Raw = m.supported_parameters ?? {};
  const inputs = list(m.architecture?.input_modalities);
  const prices = endpoints.map((e) => (e.pricing ?? []) as ImagePrice[]);
  return {
    ...base(m, keeps), kind: 'image', resolutions: values(p.resolution), aspects: values(p.aspect_ratio), qualities: values(p.quality).filter((q) => q !== 'auto'),
    maxReferences: Number(p.input_references?.max ?? 0), needsPicture: !inputs.includes('text'), transparent: values(p.background).includes('transparent'),
    // Any of the model's hosts may answer, so the dearest one sets the price.
    cost: (ask) => dearest(prices.map((price) => imageCost(price, ask))),
  };
};

export const toVideoModel = (m: Raw, keeps: Set<string>): VideoModel => ({
  ...base(m, keeps), kind: 'video', resolutions: list(m.supported_resolutions), aspects: list(m.supported_aspect_ratios),
  seconds: list(m.supported_durations).map(Number).filter((s) => s > 0).sort((a, b) => a - b), frames: list(m.supported_frame_images),
  tasks: list(m.supported_tasks), audio: Boolean(m.generate_audio), takes: (m.input_modalities ?? []).map((i: Raw) => String(i.type)),
  needs: list(m.required_input_modalities), upscales: Object.keys(m.pricing_skus ?? {}).some((key) => key.includes('megapixel_second')),
  cost: (ask) => videoCost((m.pricing_skus ?? {}) as Record<string, string>, ask),
});

export const toTextModel = (m: Raw, kind: 'voice' | 'song' | 'listen', keeps: Set<string>): StudioModel => {
  const price = (m.pricing ?? {}) as TextPrice;
  if (kind === 'voice') return { ...base(m, keeps), kind, voices: list(m.supported_voices), cost: (text) => voiceCost(price, text) };
  if (kind === 'song') return { ...base(m, keeps), kind, cost: () => songCost(price) };
  return { ...base(m, keeps), kind, cost: (seconds) => listenCost(price, seconds) };
};

// A price for the smallest ordinary request. A model that can't answer this can't be offered.
export const samplePrice = (m: StudioModel): number | null => {
  if (m.kind === 'image') return m.cost({ model: m.id, resolution: m.resolutions[0] ?? '1K', quality: m.qualities[0] ?? null, references: 0 });
  if (m.kind === 'video') return m.cost({ resolution: m.resolutions[0] ?? null, seconds: m.seconds[0] ?? 1, audio: m.audio, images: 0, inputSeconds: 0 });
  if (m.kind === 'voice') return m.cost('Hello');
  if (m.kind === 'song') return m.cost();
  return m.cost(1);
};

const inTurn = async <T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
};

export const createCatalog = (fetchImpl: typeof fetch = fetch, now: () => number = Date.now, more: StudioModel[] = []): Catalog => {
  const read = async (path: string): Promise<any> => {
    const response = await fetchImpl(`${API}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`openrouter answered ${response.status}`);
    return response.json();
  };

  const load = async (): Promise<StudioModel[]> => {
    const [images, videos, speech, audio, listening, zdr] = await Promise.all([
      read('/images/models'), read('/videos/models'), read('/models?output_modalities=speech'), read('/models?output_modalities=audio'),
      read('/models?output_modalities=transcription'), read('/endpoints/zdr'),
    ]);
    const keeps = new Set<string>((zdr.data as Raw[]).map((e) => String(e.model_id)));
    // One picture model's missing price list only hides that model.
    const imageModels = await inTurn(images.data as Raw[], async (m) => {
      const prices = await read(`/images/models/${m.id}/endpoints`).catch(() => ({ endpoints: [] }));
      return toImageModel(m, (prices.endpoints ?? []) as Raw[], keeps);
    });
    const text = (raw: any, kind: 'voice' | 'song' | 'listen') => (raw.data as Raw[])
      // Batch models answer hours later.
      .filter((m) => !String(m.id).endsWith(':batch'))
      .map((m) => toTextModel(m, kind, keeps));
    const models = [
      ...imageModels, ...(videos.data as Raw[]).map((m) => toVideoModel(m, keeps)), ...text(speech, 'voice'), ...text(audio, 'song'), ...text(listening, 'listen'),
    ].filter((m) => samplePrice(m) !== null);
    if (models.length === 0) throw new Error('no models');
    return [...models, ...more];
  };

  let models: StudioModel[] | null = null;
  let nextLoad = 0;
  let loading: Promise<void> | null = null;

  const refresh = () => {
    loading ??= load()
      .then((loaded) => { models = loaded; nextLoad = now() + FRESH_MS; }, () => { nextLoad = now() + RETRY_MS; })
      .finally(() => { loading = null; });
    return loading;
  };

  return {
    async all() {
      // With a list in hand, answer from it and refresh behind it.
      if (now() >= nextLoad) {
        const pending = refresh();
        if (!models) await pending;
      } else if (!models && loading) await loading;
      if (!models) throw new CatalogUnavailableError('model list unavailable');
      return models;
    },
  };
};
