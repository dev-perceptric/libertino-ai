import { creditsFor } from '@libertino/contracts';
import { describe, expect, it } from 'vitest';
import { fakeOpenRouter } from '../../test/openrouter.js';
import { createCatalog } from './catalog.js';
import { FAL_MODELS, withFal } from './fal.js';
import { createMaker, MakerError, type VideoRequest } from './maker.js';

const none = Buffer.alloc(0);
const setup = (key: string | null = 'fal-secret') => {
  const router = fakeOpenRouter({ picture: none, video: Buffer.from('a video'), silent: none, voice: none, song: none });
  return { ...router, maker: withFal(createMaker('router-secret', router.fetch), key, router.fetch) };
};
const ask = (more: Partial<VideoRequest>): VideoRequest => ({ model: 'fal/h3-max-turbo', zdr: false, prompt: 'A red kite', seconds: 5, references: [], ...more });
const picture = { type: 'image' as const, url: 'data:image/png;base64,AA' };
// Where a request goes and what it says.
const order = async (more: Partial<VideoRequest>) => {
  const { maker, sent } = setup();
  await maker.startVideo(ask(more));
  return { at: sent[0].url.replace('https://queue.fal.run/', ''), body: sent[0].body, headers: sent[0].headers };
};
const credits = (id: string, seconds: number, resolution: string | null, references = 0) =>
  creditsFor(FAL_MODELS.find((m) => m.id === id)!.cost({ resolution, seconds, audio: true, images: references, references, inputSeconds: 0 })!);

describe('fal’s models', () => {
  it('sit beside OpenRouter’s only when they are asked for', async () => {
    const { fetch } = setup();
    const ids = (models: { id: string }[]) => models.map((m) => m.id).filter((id) => id.startsWith('fal/'));
    expect(ids(await createCatalog(fetch).all())).toEqual([]);
    expect(ids(await createCatalog(fetch, Date.now, FAL_MODELS).all())).toEqual(['fal/h3-max-turbo', 'fal/kling-4', 'fal/heygen-video-agent']);
  });
  it('cost what fal’s pages say, with our markup', () => {
    expect(credits('fal/h3-max-turbo', 5, '768p')).toBe(36);
    expect(credits('fal/h3-max-turbo', 5, '480p')).toBe(23);
    expect(credits('fal/h3-max-turbo', 5, '1080p')).toBe(72);
    expect(credits('fal/h3-max-turbo', 5, '768p', 1)).toBe(72);
    expect(credits('fal/kling-4', 5, '720p')).toBe(142);
    expect(credits('fal/kling-4', 5, '1080p')).toBe(212);
    expect(credits('fal/heygen-video-agent', 15, null)).toBe(92);
  });
  it('have a price for every setting they offer', () => {
    for (const m of FAL_MODELS) for (const resolution of m.resolutions.length > 0 ? m.resolutions : [null]) expect(m.cost({ resolution, seconds: 5, audio: true, images: 0, inputSeconds: 0 }), `${m.id} ${resolution}`).toBeGreaterThan(0);
  });
});

describe('a request to fal', () => {
  it('asks fal to store nothing, and carries only fal’s key', async () => {
    const { headers, at, body } = await order({ resolution: '768p', aspect: '9:16' });
    expect(headers.get('authorization')).toBe('Key fal-secret');
    expect(headers.get('x-fal-store-io')).toBe('0');
    expect(JSON.parse(headers.get('x-fal-object-lifecycle-preference')!)).toEqual({ expiration_duration_seconds: 3600 });
    expect(at).toBe('minimax/h3-max-turbo/text-to-video');
    expect(body).toEqual({ prompt: 'A red kite', prompt_expansion_mode: 'balanced', duration: 5, resolution: '768P', aspect_ratio: '9:16' });
  });
  it('starts H3 Max Turbo from a picture or follows references', async () => {
    const start = await order({ firstFrame: 'first', aspect: '9:16' });
    expect(start.at).toBe('minimax/h3-max-turbo/image-to-video');
    expect(start.body).toMatchObject({ image_url: 'first' });
    // The picture decides the shape, and this address doesn't know the setting.
    expect(start.body).not.toHaveProperty('aspect_ratio');
    const follow = await order({ references: [picture] });
    expect(follow.at).toBe('minimax/h3-max-turbo/reference-to-video');
    expect(follow.body).toMatchObject({ reference_image_urls: [picture.url] });
  });
  it('uses the right one of Kling’s addresses', async () => {
    const kling = (more: Partial<VideoRequest>) => order({ model: 'fal/kling-4', resolution: '1080p', ...more });
    expect((await kling({})).at).toBe('kling/v4/text-to-video');
    expect(await kling({ firstFrame: 'first', lastFrame: 'last' })).toMatchObject({ at: 'kling/v4/image-to-video', body: { start_image_url: 'first', end_image_url: 'last' } });
    // Its picture address needs a first frame.
    expect(await kling({ lastFrame: 'last' })).toMatchObject({ at: 'kling/v4/reference-to-video', body: { end_image_url: 'last', prompt: 'A red kite' } });
  });
  it('names Kling’s references, unless the words already do', async () => {
    const said = async (prompt: string) => (await order({ model: 'fal/kling-4', prompt, references: [picture, picture] })).body.prompt;
    expect(await said('A red kite')).toBe('A red kite Follow these references: @Image1, @Image2.');
    expect(await said('@Image1 flies past @Image2')).toBe('@Image1 flies past @Image2');
  });
  it('asks the HeyGen agent for the length in words, and to remember nothing', async () => {
    const { at, body } = await order({ model: 'fal/heygen-video-agent', seconds: 30, aspect: '9:16' });
    expect(at).toBe('fal-ai/heygen/v3/video-agent');
    expect(body).toMatchObject({ incognito_mode: true, orientation: 'portrait' });
    expect(body.prompt).toContain('30 seconds long');
  });
});

describe('a job at fal', () => {
  it('is followed to the finished video, which is fetched without the key', async () => {
    const { maker, sent, state } = setup();
    state.videoPolls = 2;
    const job = await maker.startVideo(ask({}));
    expect(await maker.video(job)).toEqual({ state: 'working' });
    const news = await maker.video(job);
    if (news.state !== 'done') throw new Error(news.state);
    expect(Buffer.concat(await news.body.toArray()).toString()).toBe('a video');
    expect(sent.at(-1)).toMatchObject({ url: 'https://files.example/v1.mp4', key: null });
  });
  it('says when the model turned the words down', async () => {
    const { maker, state } = setup();
    state.falAnswers = 422;
    expect(await maker.video(await maker.startVideo(ask({})))).toEqual({ state: 'failed', refused: true });
  });
  it('doesn’t blame the words when fal has trouble, or when our balance there is empty', async () => {
    const { maker, state } = setup();
    const job = await maker.startVideo(ask({}));
    state.falAnswers = 500;
    await expect(maker.video(job)).rejects.toMatchObject({ refused: false });
    state.failWith = 403;
    await expect(maker.startVideo(ask({}))).rejects.toMatchObject({ refused: false });
    await expect(maker.startVideo(ask({}))).rejects.toBeInstanceOf(MakerError);
  });
});

it('everything else still goes to OpenRouter with its own key', async () => {
  const { maker, sent } = setup();
  const job = await maker.startVideo(ask({ model: 'google/veo-3.1-lite' }));
  await maker.video(job);
  expect(sent[0]).toMatchObject({ url: 'https://openrouter.ai/api/v1/videos', key: 'Bearer router-secret' });
  expect(sent.some((s) => s.url.includes('fal.run'))).toBe(false);
});
