import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Creation } from '@libertino/contracts';
import { fakeGuard, fakeSafety, silentLogger } from '../../test/fakes.js';
import { fakeOpenRouter, samples, type Samples } from '../../test/openrouter.js';
import { setupTestDb } from '../../test/pg.js';
import { createCatalog } from './catalog.js';
import { captionFile, captionsFrom } from './editor.js';
import { FAL_MODELS, withFal } from './fal.js';
import { createMaker } from './maker.js';
import { createMedia, probe, type Media } from './media.js';
import { createStudioStore, type StudioStore } from './store.js';
import { createStudio, OrderProblem, PROBLEMS, type Order, type StudioDeps } from './studio.js';

let db: Awaited<ReturnType<typeof setupTestDb>>;
let sql: Sql;
let store: StudioStore;
let files: Samples;
let media: Media;
let dir: string;
let user: string;
let people = 0;
const START = 1000;
const WAIT = 20_000;

// Real clips are cut here, which takes a while on a busy computer.
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });
beforeAll(async () => {
  db = await setupTestDb();
  sql = db.sql;
  store = createStudioStore(sql);
  files = samples();
  dir = await mkdtemp(path.join(tmpdir(), 'libertino-studio-'));
  media = createMedia(dir);
  await media.init();
});
afterAll(async () => {
  await db.teardown();
  await rm(dir, { recursive: true });
});

const pay = async (who: string, dollars: number) => {
  const id = await store.createCheckout(who, 'stripe', dollars);
  await store.purchase(id, who, dollars * 100);
  return id;
};

beforeEach(async () => {
  user = `user_${people++}`;
  await pay(user, START / 100);
});

const setup = (more: Partial<StudioDeps> = {}) => {
  const router = fakeOpenRouter(files);
  const guard = fakeGuard();
  const safety = fakeSafety();
  const studio = createStudio({
    apiUrl: 'https://api.test', appUrl: 'https://app.test', catalog: createCatalog(router.fetch, Date.now, FAL_MODELS), maker: withFal(createMaker('secret', router.fetch), 'secret', router.fetch), media, store, guard, safety,
    download: async () => Readable.from([files.picture]), logger: silentLogger(), now: () => new Date(), card: true, crypto: false, pollMs: 5, ...more,
  });
  const make = async (order: Order): Promise<Creation> => {
    const { creation } = await studio.start(user, order);
    return (await studio.wait(user, creation.id, WAIT)) as Creation;
  };
  return { studio, make, ...router, guard, safety };
};

const fileOf = (c: Creation) => path.join(dir, String(c.url).split('/').pop() as string);

describe('credits', () => {
  it('counts a payment once however often it is reported', async () => {
    const id = await store.createCheckout(user, 'stripe', 5);
    expect(await store.purchase(id, user, 500)).toBe(true);
    expect(await store.purchase(id, user, 500)).toBe(false);
    expect(await store.balance(user)).toBe(START + 500);
  });
  it('never lets two starts spend the same credits', async () => {
    const start = () => store.start({ userId: user, kind: 'image', source: 'model', model: 'm', credits: 600, costUsd: 1 }, 6);
    const results = await Promise.all([start(), start(), start()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await store.balance(user)).toBe(400);
  });
  it('gives failed credits back once', async () => {
    const s = await store.start({ userId: user, kind: 'image', source: 'model', model: 'm', credits: 100, costUsd: 1 }, 6);
    if (!s.ok) throw new Error('did not start');
    await Promise.all([store.fail(s.id, 'x'), store.fail(s.id, 'x')]);
    await store.finish(s.id, { file: 'late', mime: 'image/png', bytes: 1, seconds: null, width: 1, height: 1 }, 1);
    expect(await store.balance(user)).toBe(START);
    expect((await store.get(user, s.id))?.status).toBe('failed');
  });
  it('takes credits back after a refund, never below zero', async () => {
    const id = await pay(user, 5);
    await store.reverse(id, user, 200);
    await store.reverse(id, user, 200);
    expect(await store.balance(user)).toBe(START + 300);
    await store.start({ userId: user, kind: 'image', source: 'model', model: 'm', credits: 1250, costUsd: 1 }, 6);
    await store.reverse(id, user, 500);
    expect(await store.balance(user)).toBe(0);
  });
  it('shows where they went, newest first, and leaves out what was given back', async () => {
    const start = async (kind: 'image' | 'video', credits: number) => {
      const s = await store.start({ userId: user, kind, source: 'model', model: 'maker/m-1', credits, costUsd: 1 }, 6);
      if (!s.ok) throw new Error('did not start');
      return s.id;
    };
    const gone = await start('image', 7);
    await store.finish(gone, { file: 'gone', mime: 'image/png', bytes: 1, seconds: null, width: 1, height: 1 }, 1);
    await store.remove(user, gone);
    await store.fail(await start('video', 90), 'x');
    const heard = await store.charge(user, 3);
    expect(heard.ok).toBe(true);
    const lines = await store.lines(user, { limit: 10 });
    const video = { kind: 'video', source: 'model', model: 'maker/m-1' };
    expect(lines.map((l) => [l.kind, l.credits, l.made, l.way])).toEqual([
      ['spend', -3, null, null], ['refund', 90, video, null], ['spend', -90, video, null], ['spend', -7, null, null], ['purchase', START, null, 'card'],
    ]);
    expect((await store.lines(user, { limit: 2, before: lines[1].id })).map((l) => l.id)).toEqual([lines[2].id, lines[3].id]);
    expect((await store.used(user, 30)).reduce((n, h) => n + h.credits, 0)).toBe(10);
    expect(await store.lines('someone else', { limit: 10 })).toEqual([]);
  });
  it('balances always equal the sum of their entries', async () => {
    const rows = await sql`select b.user_id from credit_balances b join (select user_id, sum(credits) as total from credit_entries group by 1) e using (user_id) where b.credits <> e.total`;
    expect(rows).toHaveLength(0);
  });
});

describe('making', () => {
  it('makes a video through fal, and gives the credits back when fal turns it down', async () => {
    const { make, state } = setup();
    const video = await make({ kind: 'video', prompt: 'A red kite', model: 'fal/h3-max-turbo' });
    expect(video).toMatchObject({ status: 'done', kind: 'video', credits: 36 });
    expect(await store.balance(user)).toBe(START - 36);
    state.falAnswers = 422;
    expect(await make({ kind: 'video', prompt: 'A red kite', model: 'fal/kling-4' })).toMatchObject({ status: 'failed', refunded: true });
    expect(await store.balance(user)).toBe(START - 36);
  });
  it('says when a model can’t both start from a picture and follow references', async () => {
    const { studio, make } = setup();
    const { id } = await make({ kind: 'image', prompt: 'A kite' });
    await expect(studio.quote(user, { kind: 'video', prompt: 'x', model: 'fal/h3-max-turbo', firstFrame: id, references: [id] })).rejects.toThrow('not both at once');
    expect((await studio.quote(user, { kind: 'video', prompt: 'x', model: 'fal/h3-max-turbo', references: [id] })).credits).toBe(72);
    expect((await studio.quote(user, { kind: 'video', prompt: 'x', model: 'fal/h3-max-turbo', firstFrame: id })).credits).toBe(36);
  });
  it('makes a picture, takes its price and says nothing about who asked', async () => {
    const { make, sent } = setup();
    const done = await make({ kind: 'image', prompt: 'a red door', aspect: '16:9' });
    expect(done).toMatchObject({ status: 'done', kind: 'image', credits: 7, mime: 'image/png', width: 640, height: 360, model: 'google/gemini-nano-banana-3' });
    expect(done.url).toMatch(/^https:\/\/api\.test\/files\/[0-9a-f]{64}\.png$/);
    expect(await store.balance(user)).toBe(START - 7);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ model: 'google/gemini-nano-banana-3', prompt: 'a red door', n: 1, aspect_ratio: '16:9', resolution: '1K', provider: { data_collection: 'deny', zdr: true } });
    expect(JSON.stringify(sent)).not.toContain(user);
  });

  it('keeps nothing about the request in the database', async () => {
    const { make } = setup();
    const done = await make({ kind: 'image', prompt: 'an unmistakable walrus' });
    const [row] = await sql`select c::text as all from creations c where id = ${done.id}`;
    expect(row.all).not.toContain('walrus');
  });

  it('changes a picture it made before', async () => {
    const { make, sent } = setup();
    const first = await make({ kind: 'image', prompt: 'a cup' });
    await make({ kind: 'image', prompt: 'make it blue', references: [first.id] });
    expect(sent[1].body.input_references[0].image_url.url).toMatch(/^data:image\/png;base64,/);
  });

  it('makes a video from a first picture and follows it to the end', async () => {
    const { make, sent, state } = setup();
    state.videoPolls = 3;
    const picture = await make({ kind: 'image', prompt: 'a boat' });
    const done = await make({ kind: 'video', prompt: 'it sails', seconds: 4, firstFrame: picture.id });
    expect(done).toMatchObject({ status: 'done', kind: 'video', credits: 36, mime: 'video/mp4' });
    expect(done.seconds).toBeCloseTo(2, 0);
    const start = sent.find((s) => s.url.endsWith('/videos'))!;
    // No video model offers zero retention, so only the "no data collection" half is sent.
    expect(start.body.provider).toEqual({ data_collection: 'deny' });
    expect(start.body.frame_images[0].frame_type).toBe('first_frame');
    // The key never goes to the address the finished file is on.
    expect(sent.find((s) => s.url.startsWith('https://files.example'))?.key).toBeNull();
  });

  it('makes voices and songs', async () => {
    const { make } = setup();
    expect(await make({ kind: 'voice', text: 'Good evening, everyone.' })).toMatchObject({ status: 'done', mime: 'audio/mpeg', credits: 1 });
    const song = await make({ kind: 'song', prompt: 'slow jazz' });
    expect(song).toMatchObject({ status: 'done', kind: 'song', credits: 18 });
    expect(song.seconds).toBeCloseTo(1, 0);
  });

  it('gives credits back when the model fails', async () => {
    const { make, state } = setup();
    state.failWith = 500;
    expect(await make({ kind: 'image', prompt: 'x' })).toMatchObject({ status: 'failed', refunded: true, url: null, problem: PROBLEMS.provider });
    state.failWith = 400;
    expect(await make({ kind: 'song', prompt: 'x' })).toMatchObject({ status: 'failed', problem: PROBLEMS.refused });
    state.failWith = 0;
    state.videoFails = true;
    expect(await make({ kind: 'video', prompt: 'x' })).toMatchObject({ status: 'failed', refunded: true });
    expect(await store.balance(user)).toBe(START);
  });

  it('explains what a model can’t do, before taking anything', async () => {
    const { studio, sent } = setup();
    const says = (order: Order) => studio.start(user, order).then(() => '', (e: Error) => { expect(e).toBeInstanceOf(OrderProblem); return e.message; });
    expect(await says({ kind: 'video', prompt: 'x', seconds: 7 })).toContain('4, 6, 8 seconds');
    expect(await says({ kind: 'video', prompt: 'x', seconds: 99, model: 'bytedance/seedance-2.5' })).toContain('4 to 30');
    expect(await says({ kind: 'image', prompt: 'x', model: 'nobody/nothing' })).toContain('list_models');
    expect(await says({ kind: 'image', prompt: 'x', references: ['00000000-0000-0000-0000-000000000000'] })).toContain('no creation');
    expect(await says({ kind: 'video', prompt: 'x', model: 'heygen/avatar-iv' })).toContain('make_voice');
    expect(sent).toHaveLength(0);
    expect(await store.balance(user)).toBe(START);
  });

  it('says how much is missing when credits run short, without asking the safety check', async () => {
    const { studio, guard } = setup();
    user = 'user_broke';
    await expect(studio.start(user, { kind: 'image', prompt: 'x' })).rejects.toThrow(/7 credits and there are 0 left.*in your Libertino account/);
    await expect(studio.start(user, { kind: 'edit', clips: [{ id: 'x' }] })).rejects.toThrow(OrderProblem);
    expect(guard.checks).toHaveLength(0);
  });

  it('keeps other people’s creations out of reach', async () => {
    const { studio, make } = setup();
    const mine = await make({ kind: 'image', prompt: 'x' });
    const other = 'user_other';
    await pay(other, 5);
    expect(await studio.wait(other, mine.id, 0)).toBeNull();
    expect(await studio.remove(other, mine.id)).toBe(false);
    expect(await studio.list(other, { limit: 10 })).toEqual([]);
    await expect(studio.start(other, { kind: 'image', prompt: 'x', references: [mine.id] })).rejects.toThrow('no creation');
  });
});

describe('safety', () => {
  it('stops a request the rules don’t allow before it costs anything', async () => {
    const guard = fakeGuard({ inputVerdict: { action: 'block', categories: ['S4'] } });
    const { studio, sent, safety } = setup({ guard });
    await expect(studio.start(user, { kind: 'image', prompt: 'x' })).rejects.toThrow(PROBLEMS.blocked);
    expect(sent).toHaveLength(0);
    expect(await store.balance(user)).toBe(START);
    expect(safety.increments).toEqual(['S4']);
  });
  it('points to help when someone may be in danger', async () => {
    const { studio } = setup({ guard: fakeGuard({ inputVerdict: { action: 'crisis', categories: ['S11'] } }) });
    await expect(studio.start(user, { kind: 'song', prompt: 'x' })).rejects.toThrow(/Find A Helpline/);
  });
  it('drops a finished picture that breaks the rules, and gives the credits back', async () => {
    const before = (await readdir(dir)).length;
    const { make } = setup({ guard: fakeGuard({ outputVerdicts: [{ action: 'allow', categories: ['S12'] }] }) });
    expect(await make({ kind: 'image', prompt: 'x' })).toMatchObject({ status: 'failed', refunded: true, problem: PROBLEMS.blocked });
    expect((await readdir(dir)).length).toBe(before);
  });
  it('looks at three moments of a video', async () => {
    const { make, guard } = setup();
    await make({ kind: 'video', prompt: 'x' });
    expect(guard.checks).toHaveLength(4);
  });
  it('waits when the safety check is down', async () => {
    const { studio } = setup({ guard: fakeGuard({ inputVerdict: 'unavailable' }) });
    await expect(studio.start(user, { kind: 'image', prompt: 'x' })).rejects.toThrow(PROBLEMS.safety);
  });
});

describe('restarts and old files', () => {
  it('picks videos up again and gives credits back for the rest', async () => {
    const start = (kind: 'video' | 'image') => store.start({ userId: user, kind, source: 'model', model: 'm', credits: 50, costUsd: 1 }, 6);
    const [video, picture] = [await start('video'), await start('image')];
    if (!video.ok || !picture.ok) throw new Error('did not start');
    await store.setJob(video.id, 'https://openrouter.ai/api/v1/videos/v1');
    const { studio } = setup();
    await studio.resume();
    expect(await studio.wait(user, video.id, WAIT)).toMatchObject({ status: 'done' });
    expect(await studio.wait(user, picture.id, 0)).toMatchObject({ status: 'failed', problem: PROBLEMS.interrupted });
    expect(await store.balance(user)).toBe(START - 50);
  });
  it('deletes files after their time, and when asked', async () => {
    const { studio, make } = setup();
    const [old, unwanted] = [await make({ kind: 'image', prompt: 'x' }), await make({ kind: 'image', prompt: 'x' })];
    await sql`update creations set created_at = now() - interval '31 days' where id = ${old.id}`;
    await studio.tidy();
    expect(await studio.remove(user, unwanted.id)).toBe(true);
    const left = await readdir(dir);
    expect(left).not.toContain(path.basename(fileOf(old)));
    expect(left).not.toContain(path.basename(fileOf(unwanted)));
    expect(await studio.list(user, { limit: 5 })).toEqual([]);
  });
});

describe('files people bring', () => {
  it('takes a link and an upload, by what the file really is', async () => {
    const { studio } = setup();
    expect(await studio.bring(user, 'https://shop.example/cup')).toMatchObject({ kind: 'image', source: 'upload', credits: 0, status: 'done' });
    expect(await studio.upload(user, files.voice)).toMatchObject({ kind: 'voice', mime: 'audio/mpeg' });
    expect(await studio.upload(user, files.silent)).toMatchObject({ kind: 'video', width: 360, height: 640 });
    await expect(studio.upload(user, Buffer.from('#EXTM3U\nfile:///etc/passwd'))).rejects.toThrow(PROBLEMS.file);
  });
  it('opens after a first top-up', async () => {
    const { studio } = setup();
    await expect(studio.upload('user_new', files.picture)).rejects.toThrow('once credits have been added');
  });
});

describe('the editor', () => {
  const three = async () => {
    const s = setup();
    const [video, silent, picture, voice, song] = [
      await s.studio.upload(user, files.video), await s.studio.upload(user, files.silent), await s.studio.upload(user, files.picture), await s.studio.upload(user, files.voice), await s.studio.upload(user, files.song),
    ];
    return { ...s, video, silent, picture, voice, song };
  };

  it('joins clips and pictures, with voice, music and captions, for no credits', async () => {
    const t = await three();
    const done = await t.make({
      kind: 'edit', size: '720p', shape: '9:16', join: 'crossfade',
      clips: [{ id: t.video.id, from: 0.5, to: 1.5 }, { id: t.silent.id }, { id: t.picture.id, seconds: 1 }],
      voiceover: { id: t.voice.id, start: 0.5 }, music: { id: t.song.id }, captions: [{ from: 0, to: 1, text: 'Xin chào {\\b1}' }],
    });
    expect(done).toMatchObject({ status: 'done', source: 'editor', credits: 0, width: 720, height: 1280 });
    // The voice ends last: half a second in, plus its three seconds.
    expect(done.seconds).toBeCloseTo(3.5, 1);
    expect((await probe(fileOf(done))).hasSound).toBe(true);
  });

  it.each([['cut', 3], ['fade', 3], ['crossfade', 2.67]] as const)('joins with a %s', async (join, seconds) => {
    const t = await three();
    const done = await t.make({ kind: 'edit', size: '720p', join, clips: [{ id: t.video.id }, { id: t.silent.id }] });
    expect(done.status).toBe('done');
    expect(done.width).toBe(1280);
    expect(Math.abs(done.seconds! - seconds)).toBeLessThan(0.15);
  });

  it('writes captions by ear for about a credit a minute', async () => {
    const t = await three();
    const done = await t.make({ kind: 'edit', size: '720p', fit: 'whole', clips: [{ id: t.video.id, speed: 2 }], captions: 'auto' });
    expect(done).toMatchObject({ status: 'done', credits: 1 });
    expect(done.seconds).toBeCloseTo(1, 1);
    const heard = t.sent.find((s) => s.url.endsWith('/transcriptions'))!;
    expect(heard.body.input_audio.format).toBe('mp3');
  });

  it('takes a picture from the end of a video', async () => {
    const t = await three();
    expect(await t.make({ kind: 'still', video: t.video.id, at: 'end' })).toMatchObject({ status: 'done', kind: 'image', credits: 0, width: 640 });
    expect(await t.make({ kind: 'still', video: t.video.id, at: 1 })).toMatchObject({ status: 'done' });
    await expect(t.studio.start(user, { kind: 'still', video: t.video.id, at: 60 })).rejects.toThrow('seconds long');
  });

  it('changes a video with a model, priced by its length', async () => {
    const t = await three();
    const done = await t.make({ kind: 'change', how: 'edit', video: t.video.id, prompt: 'make it snow' });
    expect(done).toMatchObject({ status: 'done', model: 'black-forest-labs/flux-video-edit' });
    const call = t.sent.find((s) => s.url.endsWith('/videos'))!;
    expect(call.body).toMatchObject({ task: 'edit', input_references: [{ type: 'video_url', video_url: { url: t.video.url } }] });
    for (const how of ['extend', 'sharpen'] as const) expect((await t.make({ kind: 'change', how, video: t.video.id, prompt: 'x' })).status).toBe('done');
  });

  it('listens to a video and writes down the words', async () => {
    const t = await three();
    expect(await t.studio.listen(user, t.video.id, {})).toMatchObject({ text: 'Hello there', credits: 1, creditsLeft: START - 1 });
    expect((await t.studio.list(user, { limit: 10 })).length).toBe(5);
    t.state.failWith = 500;
    await expect(t.studio.listen(user, t.video.id, {})).rejects.toThrow('went back');
    expect(await store.balance(user)).toBe(START - 1);
  });

  it('refuses empty and endless edits', async () => {
    const t = await three();
    await expect(t.studio.start(user, { kind: 'edit', clips: [{ id: t.video.id, from: 5 }] })).rejects.toThrow('empty');
    await expect(t.studio.start(user, { kind: 'edit', clips: Array.from({ length: 20 }, () => ({ id: t.picture.id, seconds: 100 })) })).rejects.toThrow('10 minutes');
  });

  it('keeps commands out of captions and breaks lines at pauses', () => {
    expect(captionFile([{ from: 0, to: 61.5, text: '{\\pos(1,1)}hi\nthere' }], [1080, 1920])).toContain('Dialogue: 0,0:00:00.00,0:01:01.50,Words,,0,0,0,,pos(1,1)hi there');
    const words = ['One', 'two.', 'Three', 'four'].map((text, i) => ({ text, start: i, end: i + 0.8 }));
    expect(captionsFrom(words)).toEqual([{ from: 0, to: 1.8, text: 'One two.' }, { from: 2, to: 3.8, text: 'Three four' }]);
  });
});
