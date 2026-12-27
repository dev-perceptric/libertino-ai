import { describe, expect, it } from 'vitest';
import { creditsFor } from '@libertino/contracts';
import { fakeOpenRouter } from '../../test/openrouter.js';
import { createCatalog, samplePrice, type ImageModel, type StudioModel, type VideoModel, type VoiceModel } from './catalog.js';
import { listenCost, spokenSeconds, voiceCost } from './prices.js';

const none = Buffer.alloc(0);
const { fetch } = fakeOpenRouter({ picture: none, video: none, silent: none, voice: none, song: none });
const models = await createCatalog(fetch).all();
const get = <T extends StudioModel>(id: string) => models.find((m) => m.id === id) as T;

const image = (id: string, resolution = '1K', quality: string | null = null, references = 0) => get<ImageModel>(id).cost({ model: id, resolution, quality, references });
const video = (id: string, resolution: string | null, seconds: number, more: Partial<Parameters<VideoModel['cost']>[0]> = {}) =>
  get<VideoModel>(id).cost({ resolution, seconds, audio: true, images: 0, inputSeconds: 0, ...more });

describe('the model list', () => {
  it('offers more than 200 models with a price', () => {
    const count = (kind: string) => models.filter((m) => m.kind === kind).length;
    expect({ image: count('image'), video: count('video'), voice: count('voice'), song: count('song'), listen: count('listen') }).toEqual({ image: 70, video: 37, voice: 56, song: 3, listen: 41 });
    expect(models.length).toBeGreaterThan(200);
  });
  it('gives every model a sensible price', () => {
    for (const m of models) {
      const price = samplePrice(m);
      expect(price, m.id).toBeGreaterThanOrEqual(0);
      expect(price, m.id).toBeLessThan(5);
    }
  });
  it('leaves out models that take hours or can’t be priced', () => {
    expect(models.some((m) => m.id.endsWith(':batch'))).toBe(false);
    expect(get('openai/gpt-audio')).toBeUndefined();
  });
});

describe('pictures', () => {
  it('follows the size', () => {
    expect(image('sourceful/riverflow-v2.7-pro', '2K')).toBeCloseTo(0.15);
    expect(image('sourceful/riverflow-v2.7-pro', '1K')).toBeCloseTo(0.13);
    expect(image('google/gemini-nano-banana-3')).toBeCloseTo(0.0336);
    expect(image('google/gemini-nano-banana-3', '4K')).toBeCloseTo(0.1134);
    expect(image('google/gemini-nano-banana-3', '8K')).toBeCloseTo(0.3402);
    expect(image('google/gemini-nano-banana-2.1', '4K')).toBeCloseTo(0.1134);
    expect(image('google/gemini-3.1-flash-image', '4K')).toBeCloseTo(0.1512);
    expect(image('bytedance-seed/seedream-5-5', '4K')).toBeCloseTo(0.079);
  });
  it('follows the quality', () => {
    expect(image('black-forest-labs/flux-3-1-image', '4K', 'high')).toBeCloseTo(0.21);
    expect(image('black-forest-labs/flux-3-1-image', '4K', 'low')).toBeCloseTo(0.0825);
    expect(image('openai/gpt-image-2', '1K', 'high')!).toBeGreaterThan(image('openai/gpt-image-2', '1K', 'low')! * 5);
  });
  it('counts reference pictures', () => {
    expect(image('sourceful/riverflow-v2-pro', '1K', null, 2)).toBeCloseTo(0.55);
    expect(image('krea/krea-2-large', '1K', null, 1)).toBeCloseTo(0.065);
  });
  it('takes the dearest line when none fits', () => {
    expect(image('black-forest-labs/flux-3-image-klein', '8K')).toBeGreaterThanOrEqual(0.036);
  });
});

describe('videos', () => {
  it('follows size, length and sound', () => {
    expect(video('google/veo-3.1-lite', '720p', 4)).toBeCloseTo(0.2);
    expect(video('google/veo-3.1-lite', '720p', 4, { audio: false })).toBeCloseTo(0.12);
    expect(video('google/veo-3.1-lite', '1080p', 4)).toBeCloseTo(0.32);
    expect(video('google/veo-3.1', '4K', 8)).toBeCloseTo(4.8);
    expect(video('alibaba/happywan-prime', '4K', 2)).toBeCloseTo(1.02);
    expect(video('minimax/hailuo-3-max', '768p', 5)).toBeCloseTo(0.4);
    expect(video('black-forest-labs/flux-3-1-video', '720p', 5)).toBeCloseTo(0.6);
  });
  it('counts video tokens', () => {
    expect(video('bytedance/seedance-2.5', '720p', 5)).toBeCloseTo(1.1556, 3);
    expect(video('bytedance/seedance-2.5', '720p', 5, { inputSeconds: 5 })).toBeCloseTo(1.3824, 3);
  });
  it('counts pictures and source video', () => {
    expect(video('x-ai/grok-imagine-video-1.5', '480p', 1, { images: 2 })).toBeCloseTo(0.1);
    expect(video('alibaba/happywan', '720p', 4, { inputSeconds: 4 })).toBeCloseTo(0.8);
    expect(video('meta/muse-video-2', '720p', 4, { inputSeconds: 4 })).toBeCloseTo(0.64);
  });
  it('keeps a model’s minimum', () => {
    expect(video('runway/aleph-2', null, 1, { inputSeconds: 1 })).toBeCloseTo(0.56);
  });
});

describe('voices and listening', () => {
  it('charges by letter, and by the sound where the model does', () => {
    expect(get<VoiceModel>('elevenlabs/eleven-v4').cost('a'.repeat(1000))).toBeCloseTo(0.08);
    const text = 'a'.repeat(1100);
    expect(voiceCost({ prompt: '0', completion: '0.0025' }, text)).toBeCloseTo(0.25);
    expect(voiceCost({ prompt: '0', completion: '0.00001' }, text)).toBeCloseTo(0.032);
  });
  it('knows that some scripts say more in each character', () => {
    expect(spokenSeconds('你好你好你好你')).toBe(2);
    expect(spokenSeconds('hello world')).toBe(1);
  });
  it('reads per-second, per-hour and per-token prices', () => {
    expect(listenCost({ prompt: '0.0001', completion: '0' }, 60)).toBeCloseTo(0.006);
    expect(listenCost({ prompt: '0.36', completion: '0' }, 3600)).toBeCloseTo(0.36);
    expect(listenCost({ prompt: '0.000002', completion: '0.000012' }, 60)).toBeCloseTo(0.0096);
  });
});

it('turns a cost into credits, rounding up but never by a crumb', () => {
  expect([0.1, 0.0336, 0.25, 0, 0.01].map(creditsFor)).toEqual([18, 7, 45, 1, 2]);
});
