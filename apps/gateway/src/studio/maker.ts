import { Readable } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';

// Calls to OpenRouter. Every request asks for no data collection, and for zero retention wherever the model offers it
// (no video model does). None carries a user id, and errors never repeat what was asked for.

export class MakerError extends Error {
  // `refused` means the model's maker turned the request down; asking again the same way won't help.
  constructor(readonly refused: boolean, cause?: unknown) {
    super('the model failed', { cause });
  }
}

export type Made = { body: Readable | Buffer; pcm?: boolean; costUsd: number | null };
export type VideoState = { state: 'working' } | { state: 'failed'; refused: boolean } | { state: 'done'; body: Readable; costUsd: number | null };
export type Heard = { text: string; words: { start: number; end: number; text: string }[]; costUsd: number | null };

export type Picture = { url: string };
export type ImageRequest = { model: string; zdr: boolean; prompt: string; references: string[]; aspect?: string; resolution?: string; quality?: string; transparent?: boolean };
export type VideoRequest = {
  model: string; zdr: boolean; prompt?: string; seconds?: number; aspect?: string; resolution?: string; audio?: boolean; firstFrame?: string; lastFrame?: string;
  references: { type: 'image' | 'video' | 'audio'; url: string }[]; task?: string;
};
export type VoiceRequest = { model: string; zdr: boolean; text: string; voice?: string; style?: string; speed?: number };

export type Maker = {
  image(request: ImageRequest): Promise<Made>;
  // Answers the job's own address, which `video` then asks for news.
  startVideo(request: VideoRequest): Promise<string>;
  video(job: string): Promise<VideoState>;
  voice(request: VoiceRequest): Promise<Made>;
  song(request: { model: string; zdr: boolean; prompt: string }): Promise<Made>;
  listen(request: { model: string; zdr: boolean; audio: Buffer; format: string; language?: string }): Promise<Heard>;
};

const API = 'https://openrouter.ai/api/v1';
export const MAKE_TIMEOUT_MS = 8 * 60_000;
export const ASK_TIMEOUT_MS = 30_000;
export const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
// 4xx answers that say the request itself was the trouble, not the key, the balance or the traffic.
const REFUSED = [400, 403, 422, 451];

/* eslint-disable @typescript-eslint/no-explicit-any -- provider answers are read field by field. */

const privacy = (zdr: boolean) => ({ data_collection: 'deny', ...(zdr ? { zdr: true } : {}) });
const picture = (url: string) => ({ type: 'image_url', image_url: { url } });
const reference = ({ type, url }: { type: string; url: string }) => ({ type: `${type}_url`, [`${type}_url`]: { url } });
const costOf = (usage: any): number | null => (typeof usage?.cost === 'number' ? usage.cost : null);

// The key goes only to OpenRouter's own machines, whatever address an answer names.
const isOpenRouter = (address: string): boolean => {
  const url = new URL(address);
  return url.protocol === 'https:' && (url.hostname === 'openrouter.ai' || url.hostname.endsWith('.openrouter.ai'));
};

export const toStream = (response: Response): Readable => {
  if (!response.body) throw new MakerError(false);
  return Readable.fromWeb(response.body as unknown as WebStream);
};

// Songs come back in the pieces of a chat answer.
const readSong = async (response: Response): Promise<{ sound: Buffer; costUsd: number | null }> => {
  if (!(response.headers.get('content-type') ?? '').includes('event-stream')) {
    const data: any = await response.json();
    return { sound: Buffer.from(String(data?.choices?.[0]?.message?.audio?.data ?? ''), 'base64'), costUsd: costOf(data?.usage) };
  }
  const pieces: Buffer[] = [];
  let costUsd: number | null = null;
  let rest = '';
  const read = (line: string) => {
    if (!line.startsWith('data:') || line.includes('[DONE]')) return;
    const data: any = JSON.parse(line.slice(5));
    if (data.error) throw new Error('song stream failed');
    const piece = data.choices?.[0]?.delta?.audio?.data;
    if (typeof piece === 'string') pieces.push(Buffer.from(piece, 'base64'));
    costUsd = costOf(data.usage) ?? costUsd;
  };
  const decoder = new TextDecoder();
  for await (const chunk of toStream(response)) {
    const lines = (rest + decoder.decode(chunk as Buffer, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    lines.forEach(read);
  }
  read(rest);
  return { sound: Buffer.concat(pieces), costUsd };
};

export type Send = (url: string, body: unknown, timeoutMs: number) => Promise<Response>;

// `keyFor` answers the headers that carry the key, and none for an address the key must not go to.
export const createSend = (keyFor: (url: string) => Record<string, string>, refused: number[], fetchImpl: typeof fetch): Send =>
  async (url, body, timeoutMs) => {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...keyFor(url), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new MakerError(false, error);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new MakerError(refused.includes(response.status), new Error(`answered ${response.status}`));
    }
    return response;
  };

export const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw error instanceof MakerError ? error : new MakerError(false, error);
  }
};

export const createMaker = (apiKey: string, fetchImpl: typeof fetch = fetch): Maker => {
  const send = createSend((url): Record<string, string> => (isOpenRouter(url) ? { Authorization: `Bearer ${apiKey}` } : {}), REFUSED, fetchImpl);

  return {
    image: (r) => guarded(async () => {
      const response = await send(`${API}/images`, {
        model: r.model,
        prompt: r.prompt || undefined,
        n: 1,
        aspect_ratio: r.aspect,
        resolution: r.resolution,
        quality: r.quality,
        ...(r.transparent ? { background: 'transparent' } : {}),
        ...(r.references.length > 0 ? { input_references: r.references.map(picture) } : {}),
        provider: privacy(r.zdr),
      }, MAKE_TIMEOUT_MS);
      const data: any = await response.json();
      const b64 = data?.data?.[0]?.b64_json;
      if (typeof b64 !== 'string' || b64 === '') throw new Error('no picture in the answer');
      return { body: Buffer.from(b64, 'base64'), costUsd: costOf(data.usage) };
    }),

    startVideo: (r) => guarded(async () => {
      const frames = [
        ...(r.firstFrame ? [{ ...picture(r.firstFrame), frame_type: 'first_frame' }] : []),
        ...(r.lastFrame ? [{ ...picture(r.lastFrame), frame_type: 'last_frame' }] : []),
      ];
      const response = await send(`${API}/videos`, {
        model: r.model,
        prompt: r.prompt || undefined,
        duration: r.seconds,
        aspect_ratio: r.aspect,
        resolution: r.resolution,
        generate_audio: r.audio,
        task: r.task,
        ...(frames.length > 0 ? { frame_images: frames } : {}),
        ...(r.references.length > 0 ? { input_references: r.references.map(reference) } : {}),
        provider: privacy(r.zdr),
      }, MAKE_TIMEOUT_MS);
      const data: any = await response.json();
      const job = String(data?.polling_url ?? '');
      if (!job || !isOpenRouter(job)) throw new Error('no job in the answer');
      return job;
    }),

    video: (job) => guarded(async () => {
      if (!isOpenRouter(job)) throw new Error('not an OpenRouter job');
      const data: any = await (await send(job, undefined, ASK_TIMEOUT_MS)).json();
      if (['failed', 'cancelled', 'expired'].includes(data?.status)) return { state: 'failed', refused: data.status === 'failed' };
      if (data?.status !== 'completed') return { state: 'working' };
      const url = data.unsigned_urls?.[0] ?? data.urls?.[0];
      if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('no video in the answer');
      return { state: 'done', body: toStream(await send(url, undefined, DOWNLOAD_TIMEOUT_MS)), costUsd: costOf(data.usage) };
    }),

    voice: (r) => guarded(async () => {
      const response = await send(`${API}/audio/speech`, {
        model: r.model, input: r.text, voice: r.voice, instructions: r.style, speed: r.speed, response_format: 'mp3', provider: privacy(r.zdr),
      }, MAKE_TIMEOUT_MS);
      const type = response.headers.get('content-type') ?? '';
      if (type.includes('json')) throw new Error('no sound in the answer');
      return { body: toStream(response), pcm: /pcm|l16/i.test(type), costUsd: null };
    }),

    song: (r) => guarded(async () => {
      const response = await send(`${API}/chat/completions`, {
        model: r.model, messages: [{ role: 'user', content: r.prompt }], modalities: ['text', 'audio'], stream: true, stream_options: { include_usage: true }, provider: privacy(r.zdr),
      }, MAKE_TIMEOUT_MS);
      const { sound, costUsd } = await readSong(response);
      if (sound.length === 0) throw new Error('no song in the answer');
      return { body: sound, costUsd };
    }),

    listen: (r) => guarded(async () => {
      const response = await send(`${API}/audio/transcriptions`, {
        model: r.model, input_audio: { data: r.audio.toString('base64'), format: r.format }, language: r.language, response_format: 'verbose_json', timestamp_granularities: ['word'],
        provider: privacy(r.zdr),
      }, MAKE_TIMEOUT_MS);
      const data: any = await response.json();
      const words = Array.isArray(data?.words) ? data.words : [];
      return {
        text: String(data?.text ?? ''),
        words: words.map((w: any) => ({ start: Number(w.start), end: Number(w.end), text: String(w.word) })),
        costUsd: costOf(data?.usage),
      };
    }),
  };
};
