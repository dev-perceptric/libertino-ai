import type { VideoModel } from './catalog.js';
import {
  ASK_TIMEOUT_MS, createSend, DOWNLOAD_TIMEOUT_MS, guarded, MAKE_TIMEOUT_MS, MakerError, toStream, type Maker, type VideoRequest, type VideoState,
} from './maker.js';

// Three video models that OpenRouter doesn't have, made through fal. fal is asked not to store the request and to delete
// its files after an hour. Prices and settings come from fal's model pages and its own client (1.11.0), checked 2026-12-27.
// fal has no public price list to read, so look at the pages again when a model changes.

const QUEUE = 'https://queue.fal.run';
const KEEP_SECONDS = 60 * 60;
// A 403 from fal means the key or the balance, never the request.
const REFUSED = [400, 422];

type Input = Record<string, unknown>;
type FalModel = VideoModel & { order: (r: VideoRequest) => { path: string; input: Input } };

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const created = (day: string): number => Date.parse(day) / 1000;
const pictures = (r: VideoRequest): string[] => r.references.filter((x) => x.type === 'image').map((x) => x.url);
const common = { kind: 'video', about: '', keepsNothing: false, audio: true, upscales: false } as const;

const TURBO_RATE: Record<string, number> = { '480p': 0.025, '768p': 0.04, '1080p': 0.08 };
// Following references costs twice as much.
const TURBO_REFERENCE_TIMES = 2;
const KLING_RATE: Record<string, number> = { '720p': 0.157, '1080p': 0.235 };
const HEYGEN_RATE = 0.034;
const KLING_NAMES_PICTURES = /@image\d/i;

const priced = (rate: number | undefined, seconds: number): number | null => (rate === undefined ? null : rate * seconds);

const falModels: FalModel[] = [
  {
    ...common, tasks: [], needs: ['text'],
    id: 'fal/h3-max-turbo', name: 'H3 Max Turbo', maker: 'MiniMax', created: created('2026-09-01'),
    resolutions: ['480p', '768p', '1080p'], aspects: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: range(5, 15),
    frames: ['first_frame', 'last_frame'], takes: ['text', 'image'], oneWay: true,
    cost: ({ resolution, seconds, references = 0 }) => priced(TURBO_RATE[resolution ?? '768p'], seconds * (references > 0 ? TURBO_REFERENCE_TIMES : 1)),
    order: (r) => {
      const input = { prompt: r.prompt, prompt_expansion_mode: 'balanced', duration: r.seconds, resolution: r.resolution?.toUpperCase() };
      const references = pictures(r);
      if (references.length > 0) return { path: 'minimax/h3-max-turbo/reference-to-video', input: { ...input, aspect_ratio: r.aspect, reference_image_urls: references } };
      if (r.firstFrame || r.lastFrame) return { path: 'minimax/h3-max-turbo/image-to-video', input: { ...input, image_url: r.firstFrame, end_image_url: r.lastFrame } };
      return { path: 'minimax/h3-max-turbo/text-to-video', input: { ...input, aspect_ratio: r.aspect } };
    },
  },
  {
    ...common, tasks: [], needs: ['text'],
    id: 'fal/kling-4', name: 'Kling 4.0', maker: 'Kling', created: created('2026-10-01'),
    resolutions: ['720p', '1080p'], aspects: ['16:9', '9:16', '1:1', '21:9'], seconds: range(3, 30), frames: ['first_frame', 'last_frame'], takes: ['text', 'image'],
    cost: ({ resolution, seconds }) => priced(KLING_RATE[resolution ?? '1080p'], seconds),
    order: (r) => {
      const input = { prompt: r.prompt, duration: r.seconds, resolution: r.resolution };
      const frames = { start_image_url: r.firstFrame, end_image_url: r.lastFrame };
      const references = pictures(r);
      if (references.length > 0 || (r.lastFrame && !r.firstFrame)) {
        // Kling only looks at a reference its words name.
        const named = references.length === 0 || KLING_NAMES_PICTURES.test(r.prompt ?? '')
          ? r.prompt : `${r.prompt} Follow these references: ${references.map((_, i) => `@Image${i + 1}`).join(', ')}.`;
        return { path: 'kling/v4/reference-to-video', input: { ...input, ...frames, prompt: named, aspect_ratio: r.aspect, image_urls: references.length > 0 ? references : undefined } };
      }
      if (r.firstFrame) return { path: 'kling/v4/image-to-video', input: { ...input, ...frames } };
      return { path: 'kling/v4/text-to-video', input: { ...input, aspect_ratio: r.aspect } };
    },
  },
  {
    ...common, tasks: [], needs: ['text'],
    id: 'fal/heygen-video-agent', name: 'HeyGen Video Agent', maker: 'HeyGen', created: created('2026-08-01'),
    resolutions: [], aspects: ['16:9', '9:16'], seconds: [15, 30, 60, 90], frames: [], takes: ['text'],
    cost: ({ seconds }) => priced(HEYGEN_RATE, seconds),
    // It has no setting for the length, so the words ask for it. Memory is off: every request goes out under one account.
    order: (r) => ({
      path: 'fal-ai/heygen/v3/video-agent',
      input: {
        prompt: `${r.prompt}\n\nMake the finished video ${r.seconds} seconds long, and no longer.`, incognito_mode: true,
        orientation: r.aspect === undefined ? undefined : r.aspect === '9:16' ? 'portrait' : 'landscape',
      },
    }),
  },
];

export const FAL_MODELS: VideoModel[] = falModels.map(({ order: _order, ...model }) => model);

const isQueue = (address: string): boolean => URL.canParse(address) && new URL(address).origin === QUEUE;

/* eslint-disable @typescript-eslint/no-explicit-any -- fal's answers are read field by field. */

// Sends fal's models and jobs to fal, and everything else to the maker given.
export const withFal = (maker: Maker, falKey: string | null, fetchImpl: typeof fetch = fetch): Maker => {
  if (!falKey) return maker;
  const headers = {
    Authorization: `Key ${falKey}`,
    'X-Fal-Store-IO': '0',
    'X-Fal-Object-Lifecycle-Preference': JSON.stringify({ expiration_duration_seconds: KEEP_SECONDS }),
  };
  const send = createSend((url): Record<string, string> => (isQueue(url) ? headers : {}), REFUSED, fetchImpl);

  const news = async (job: string): Promise<VideoState> => {
    const state: any = await (await send(`${job}/status`, undefined, ASK_TIMEOUT_MS)).json();
    if (state?.status !== 'COMPLETED') return { state: 'working' };
    let answer: any;
    try {
      // A request that failed is "completed" too, and says why only here.
      answer = await (await send(job, undefined, ASK_TIMEOUT_MS)).json();
    } catch (error) {
      if (error instanceof MakerError && error.refused) return { state: 'failed', refused: true };
      throw error;
    }
    const url = answer?.video?.url;
    if (typeof url !== 'string' || !url.startsWith('https://')) return { state: 'failed', refused: false };
    return { state: 'done', body: toStream(await send(url, undefined, DOWNLOAD_TIMEOUT_MS)), costUsd: null };
  };

  return {
    ...maker,
    startVideo: (r) => {
      const model = falModels.find((m) => m.id === r.model);
      if (!model) return maker.startVideo(r);
      return guarded(async () => {
        const { path, input } = model.order(r);
        const data: any = await (await send(`${QUEUE}/${path}`, input, MAKE_TIMEOUT_MS)).json();
        const job = String(data?.response_url ?? '');
        if (!isQueue(job)) throw new Error('no job in the answer');
        return job;
      });
    },
    video: (job) => (isQueue(job) ? guarded(() => news(job)) : maker.video(job)),
  };
};
