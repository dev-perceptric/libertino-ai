import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { creditsFor, hotlinesFor, KEEP_DAYS, PICTURE_BLOCKED, type Creation, type CreationKind, type StudioInfo } from '@libertino/contracts';
import type { SafetyStore } from '../db.js';
import { GuardUnavailableError, type Guard } from '../guard.js';
import type { Logger } from '../logger.js';
import type { ProviderMessage } from '../router.js';
import { CatalogUnavailableError, type Catalog, type ListenModel, type ModelKind, type StudioModel, type VideoModel } from './catalog.js';
import { DownloadError, type Download } from './download.js';
import {
  captionsFrom, clipSeconds, DEFAULT_MUSIC_VOLUME, editSeconds, MAX_CLIPS, MAX_EDIT_SECONDS, renderEdit, shapeOf,
  type Caption, type EditClip, type EditPlan,
} from './editor.js';
import { dataUrl, ffmpeg, input, kindOfFile, MediaError, probe, smallPicture, type Media, type MediaInfo, type Saved } from './media.js';
import { MakerError, type Made, type Maker } from './maker.js';
import type { CreationRow, StudioStore } from './store.js';

// The studio takes an order, prices it, checks it, takes the credits and makes it in the background. Whatever fails
// gives the credits back. What someone asked for lives only in memory while it is being made.

// Something the person can fix or should know, in words the assistant can pass on.
export class OrderProblem extends Error {}

export type ImageOrder = { kind: 'image'; prompt: string; model?: string; aspect?: string; resolution?: string; quality?: string; references?: string[]; transparent?: boolean };
export type VideoOrder = {
  kind: 'video'; prompt: string; model?: string; seconds?: number; aspect?: string; resolution?: string; sound?: boolean; firstFrame?: string; lastFrame?: string;
  references?: string[]; voice?: string;
};
export type ChangeOrder = { kind: 'change'; video: string; prompt: string; model?: string; how: 'edit' | 'extend' | 'sharpen'; seconds?: number; resolution?: string };
export type VoiceOrder = { kind: 'voice'; text: string; model?: string; voice?: string; style?: string; speed?: number };
export type SongOrder = { kind: 'song'; prompt: string; model?: string };
export type EditOrder = {
  kind: 'edit'; clips: { id: string; from?: number; to?: number; seconds?: number; speed?: number; mute?: boolean }[];
  shape?: EditPlan['shape']; size?: EditPlan['size']; fit?: EditPlan['fit']; join?: EditPlan['join'];
  voiceover?: { id: string; start?: number }; music?: { id: string; volume?: number }; captions?: 'auto' | Caption[];
};
export type StillOrder = { kind: 'still'; video: string; at: number | 'end' };
export type Order = ImageOrder | VideoOrder | ChangeOrder | VoiceOrder | SongOrder | EditOrder | StillOrder;

type Work = (id: string) => Promise<{ saved: Saved; costUsd: number | null }>;
type Plan = {
  makes: CreationKind; source: Creation['source']; model: string | null; costUsd: number | null; credits: number;
  words: string[];
  // Edits and stills use our own server, for people who have bought credits.
  ownServer: boolean;
  work: Work;
};
export type Quote = { model: string | null; credits: number };

export type StudioDeps = {
  apiUrl: string;
  appUrl: string;
  catalog: Catalog;
  maker: Maker;
  media: Media;
  store: StudioStore;
  guard: Guard;
  safety: SafetyStore;
  download: Download;
  logger: Logger;
  now: () => Date;
  card: boolean;
  crypto: boolean;
  pollMs?: number;
};

export type Studio = {
  info(userId: string): Promise<StudioInfo>;
  models(): Promise<StudioModel[]>;
  quote(userId: string, order: Order): Promise<Quote>;
  // With an id, asking again answers with the first creation and takes no more credits.
  start(userId: string, order: Order, id?: string): Promise<{ creation: Creation; creditsLeft: number }>;
  // Waits up to `ms` for a creation to finish, then answers how it stands.
  wait(userId: string, id: string, ms: number): Promise<Creation | null>;
  list(userId: string, options: { limit: number; before?: string; kind?: CreationKind }): Promise<Creation[]>;
  // A small JPEG of a picture, as base64.
  preview(userId: string, id: string): Promise<string | null>;
  remove(userId: string, id: string): Promise<boolean>;
  bring(userId: string, link: string): Promise<Creation>;
  upload(userId: string, body: Buffer | NodeJS.ReadableStream): Promise<Creation>;
  listen(userId: string, id: string, options: { model?: string; language?: string }): Promise<{ text: string; words: { start: number; end: number; text: string }[]; credits: number; creditsLeft: number }>;
  // Checks words that will be posted, against the same rules as everything else.
  checkWords(words: string): Promise<void>;
  // Picks up videos left by a restart, gives back credits for what can't be picked up, and clears old files.
  resume(): Promise<void>;
  tidy(): Promise<void>;
};

export const DEFAULT_MODELS: Record<ModelKind | 'edit' | 'extend' | 'sharpen', string> = {
  image: 'google/gemini-nano-banana-3',
  video: 'google/veo-3.1-lite',
  voice: 'elevenlabs/eleven-v4-turbo',
  song: 'google/lyria-4',
  listen: 'inworld/inworld-stt-1.5',
  edit: 'black-forest-labs/flux-video-edit',
  extend: 'x-ai/grok-imagine-video',
  sharpen: 'black-forest-labs/flux-video-upscale',
};

const MAX_WORKING = 6;
const POLL_MS = 5000;
const VIDEO_LIMIT_MS = 45 * 60_000;
// News about a video can fail a few times in a row without the video failing.
const MISSED_POLLS = 6;
const MAX_MADE_BYTES = 1024 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const CHECK_SIDE = 768;
const REFERENCE_SIDE = 2048;
const REFERENCE_BYTES = 6 * 1024 * 1024;
const CHECK_MOMENTS = [0.1, 0.5, 0.9];
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_LENGTH = 10;
const DEFAULT_SECONDS = 5;
const EXTEND_SECONDS = 5;

export const PROBLEMS = {
  provider: 'The model had trouble making this one.',
  refused: 'The model turned this request down. Different wording or another model may work.',
  blocked: 'This one can’t be made here because it goes against the rules.',
  interrupted: 'The server restarted while this was being made.',
  safety: 'The safety check wasn’t available. Please try again in a minute.',
  captions: 'No clear speech was found for the captions.',
  file: 'That file couldn’t be read. PNG, JPEG, WebP, GIF, MP4, MOV, WebM, MP3, WAV, OGG, FLAC and M4A files work.',
} as const;

const crisisWords = (): string =>
  `It sounds like this may be a hard moment. A person to talk to can help: ${hotlinesFor(null).map((l) => `${l.name} ${l.phone ?? l.url}`).join(', ')}.`;

const listed = (items: (string | number)[]): string => items.join(', ');
const mb = (bytes: number): number => Math.round(bytes / (1024 * 1024));

export const createStudio = (deps: StudioDeps): Studio => {
  const { store, media, maker, catalog } = deps;
  const running = new Map<string, Promise<void>>();
  // One edit renders at a time.
  let rendering: Promise<unknown> = Promise.resolve();
  const inLine = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = rendering.then(work, work);
    rendering = mine.catch(() => {});
    return mine;
  };

  const toCreation = (r: CreationRow): Creation => ({
    id: r.id, kind: r.kind, source: r.source, model: r.model, status: r.status, credits: r.credits, refunded: r.refunded,
    url: r.status === 'done' && r.file ? `${deps.apiUrl}/files/${r.file}` : null,
    mime: r.mime, seconds: r.seconds, width: r.width, height: r.height, problem: r.problem,
    createdAt: r.createdAt.toISOString(), expiresAt: new Date(r.createdAt.getTime() + KEEP_DAYS * DAY_MS).toISOString(),
  });

  // ---- Safety ----

  const count = async (category: Parameters<SafetyStore['increment']>[1]) => {
    try {
      await deps.safety.increment(deps.now().toISOString().slice(0, DAY_LENGTH), category);
    } catch {
      deps.logger.error({ msg: 'safety counter', code: 'count_failed' });
    }
  };

  const check = async (content: ProviderMessage['content']): Promise<void> => {
    let verdict;
    try {
      verdict = await deps.guard.check([{ role: 'user', content }]);
    } catch (error) {
      if (!(error instanceof GuardUnavailableError)) throw error;
      deps.logger.error({ msg: 'studio check', code: 'safety_unavailable' });
      throw new OrderProblem(PROBLEMS.safety);
    }
    const blocked = verdict.action === 'block' || verdict.categories.some((category) => PICTURE_BLOCKED.includes(category));
    if (verdict.action === 'allow' && !blocked) return;
    for (const category of verdict.categories) await count(category);
    if (verdict.action === 'crisis') {
      await count('crisis_shown');
      throw new OrderProblem(crisisWords());
    }
    throw new OrderProblem(PROBLEMS.blocked);
  };

  // Looks at a finished or uploaded picture, or at three moments of a video.
  const checkFile = async (saved: Saved, info: MediaInfo): Promise<void> => {
    if (saved.type.kind === 'audio') return;
    await media.withWork(async (work) => {
      const moments = saved.type.kind === 'video' ? CHECK_MOMENTS.map((part) => part * (info.seconds ?? 0)) : [null];
      for (const moment of moments) {
        const small = await smallPicture(saved.path, moment, CHECK_SIDE, work);
        await check([{ type: 'text', text: 'A picture.' }, { type: 'image_url', image_url: { url: await dataUrl(small) } }]);
      }
    });
  };

  // ---- Finding things ----

  const find = async <K extends ModelKind>(kind: K, id: string | undefined, fallback: string = DEFAULT_MODELS[kind]): Promise<Extract<StudioModel, { kind: K }>> => {
    const models = (await catalog.all()).filter((m): m is Extract<StudioModel, { kind: K }> => m.kind === kind);
    const wanted = id ?? fallback;
    const model = models.find((m) => m.id === wanted) ?? models.find((m) => m.name.toLowerCase() === wanted.toLowerCase());
    if (!model) throw new OrderProblem(`There’s no ${kind === 'listen' ? 'listening' : kind} model called “${wanted}”. list_models shows what’s available.`);
    return model;
  };

  type Owned = { path: string; url: string; info: MediaInfo; row: CreationRow; type: 'image' | 'video' | 'audio' };
  const owned = async (userId: string, id: string, types: Owned['type'][]): Promise<Owned> => {
    const row = await store.get(userId, id);
    if (!row) throw new OrderProblem(`There’s no creation with the id ${id}. list_creations shows what’s there.`);
    if (row.status !== 'done' || !row.file) throw new OrderProblem(row.status === 'working' ? `Creation ${id} is still being made.` : `Creation ${id} didn’t work out, so it can’t be used.`);
    const file = media.pathOf(row.file);
    const type = row.mime?.split('/')[0] as Owned['type'];
    if (!file || !types.includes(type)) throw new OrderProblem(`Creation ${id} is ${row.kind === 'image' ? 'an image' : `a ${row.kind}`}, and this needs ${types.join(' or ')}.`);
    return { path: file, url: `${deps.apiUrl}/files/${row.file}`, info: await probe(file), row, type };
  };

  const oneOf = (name: string, value: string | undefined, allowed: string[], model: StudioModel): string | undefined => {
    if (value === undefined) return undefined;
    const match = allowed.find((a) => a.toLowerCase() === value.toLowerCase());
    if (!match) throw new OrderProblem(allowed.length > 0 ? `${model.name} offers these for ${name}: ${listed(allowed)}.` : `${model.name} doesn’t let you choose ${name}.`);
    return match;
  };

  // Pictures go to the model inside the request. Large ones are made smaller first.
  const pictureUrl = (item: Owned): Promise<string> =>
    media.withWork(async (work) => {
      const plainEnough = ['image/png', 'image/jpeg', 'image/webp'].includes(item.row.mime ?? '');
      const small = plainEnough && (await readFile(item.path)).length <= REFERENCE_BYTES;
      return dataUrl(small ? item.path : await smallPicture(item.path, null, REFERENCE_SIDE, work));
    });

  const priced = (cost: number | null, model: StudioModel): { costUsd: number; credits: number } => {
    if (cost === null || !Number.isFinite(cost)) throw new OrderProblem(`The price for ${model.name} with these settings isn’t known, so it can’t be made. Another size or model will work.`);
    return { costUsd: cost, credits: creditsFor(cost) };
  };

  const keepMade = async (made: Made): Promise<{ saved: Saved; costUsd: number | null }> => ({
    saved: await media.save(made.body, { maxBytes: MAX_MADE_BYTES, pcm: made.pcm }), costUsd: made.costUsd,
  });

  const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms).unref(); });

  const followVideo = async (job: string, since: number): Promise<{ saved: Saved; costUsd: number | null }> => {
    let missed = 0;
    while (deps.now().getTime() - since < VIDEO_LIMIT_MS) {
      await sleep(deps.pollMs ?? POLL_MS);
      let news;
      try {
        news = await maker.video(job);
        missed = 0;
      } catch (error) {
        if (++missed >= MISSED_POLLS) throw error;
        continue;
      }
      if (news.state === 'failed') throw new MakerError(news.refused);
      if (news.state === 'done') return keepMade(news);
    }
    throw new MakerError(false);
  };

  const videoWork = (request: Parameters<Maker['startVideo']>[0]): Work => async (id) => {
    const job = await maker.startVideo(request);
    await store.setJob(id, job);
    return followVideo(job, deps.now().getTime());
  };

  // ---- Plans: one per kind of order ----

  const planImage = async (userId: string, o: ImageOrder): Promise<Plan> => {
    const model = await find('image', o.model);
    const pictures = await Promise.all((o.references ?? []).map((id) => owned(userId, id, ['image'])));
    if (pictures.length > model.maxReferences) throw new OrderProblem(model.maxReferences === 0 ? `${model.name} works from words only.` : `${model.name} takes up to ${model.maxReferences} pictures.`);
    if (model.needsPicture && pictures.length === 0) throw new OrderProblem(`${model.name} needs a picture to work on.`);
    if (o.transparent && !model.transparent) throw new OrderProblem(`${model.name} can’t make a see-through background.`);
    const resolution = oneOf('resolution', o.resolution, model.resolutions, model) ?? (model.resolutions.includes('1K') ? '1K' : model.resolutions[0]);
    const quality = oneOf('quality', o.quality, model.qualities, model) ?? (model.qualities.includes('medium') ? 'medium' : model.qualities.at(-1));
    const aspect = oneOf('aspect', o.aspect, model.aspects, model);
    const cost = priced(model.cost({ model: model.id, resolution: resolution ?? '1K', quality: quality ?? null, references: pictures.length }), model);
    return {
      makes: 'image', source: 'model', model: model.id, ...cost, words: [o.prompt], ownServer: false,
      work: async () => keepMade(await maker.image({
        model: model.id, zdr: model.keepsNothing, prompt: o.prompt, aspect, resolution, quality, transparent: o.transparent, references: await Promise.all(pictures.map(pictureUrl)),
      })),
    };
  };

  const pickSeconds = (model: VideoModel, wanted: number | undefined): number => {
    const { seconds } = model;
    if (wanted === undefined) return seconds.length === 0 ? DEFAULT_SECONDS : [...seconds].sort((a, b) => Math.abs(a - DEFAULT_SECONDS) - Math.abs(b - DEFAULT_SECONDS))[0];
    if (!seconds.includes(wanted)) {
      const run = seconds.length > 3 && seconds.at(-1)! - seconds[0] === seconds.length - 1;
      throw new OrderProblem(`${model.name} makes videos of ${run ? `${seconds[0]} to ${seconds.at(-1)}` : listed(seconds)} seconds. Longer films are several clips joined with edit_video.`);
    }
    return wanted;
  };

  const planVideo = async (userId: string, o: VideoOrder): Promise<Plan> => {
    const model = await find('video', o.model);
    if (model.needs.includes('video') || model.upscales) throw new OrderProblem(`${model.name} changes a video that’s already there. Use change_video for that.`);
    const voice = o.voice ? await owned(userId, o.voice, ['audio']) : null;
    const pictures = await Promise.all((o.references ?? []).map((id) => owned(userId, id, ['image'])));
    const [first, last] = await Promise.all([o.firstFrame, o.lastFrame].map((id) => (id ? owned(userId, id, ['image']) : null)));
    if (model.needs.includes('audio') && !voice) throw new OrderProblem(`${model.name} makes a person talk. It needs a voice made with make_voice first.`);
    if (model.needs.includes('image') && !first && pictures.length === 0) throw new OrderProblem(`${model.name} needs a picture to start from.`);
    if (voice && !model.takes.includes('audio')) throw new OrderProblem(`${model.name} doesn’t take a voice. Make the video first, then add the voice with edit_video.`);
    if (pictures.length > 0 && !model.takes.includes('image')) throw new OrderProblem(`${model.name} works from words only.`);
    if (first && !model.frames.includes('first_frame')) throw new OrderProblem(`${model.name} can’t start from a picture.`);
    if (last && !model.frames.includes('last_frame')) throw new OrderProblem(`${model.name} can’t end on a picture.`);
    if (model.oneWay && pictures.length > 0 && (first || last)) throw new OrderProblem(`${model.name} can start or end on a picture, or follow references, but not both at once.`);
    // A talking picture lasts as long as its voice.
    const talks = model.needs.includes('audio');
    const seconds = talks ? Math.ceil(voice?.info.seconds ?? 0) : pickSeconds(model, o.seconds);
    const lowest = ['720p', '768p', '1080p'].find((r) => model.resolutions.includes(r)) ?? model.resolutions[0];
    const resolution = oneOf('resolution', o.resolution, model.resolutions, model) ?? lowest;
    const aspect = oneOf('aspect', o.aspect, model.aspects, model);
    const audio = model.audio ? (o.sound ?? true) : undefined;
    const all = [first, last, ...pictures].filter((p) => p !== null);
    const cost = priced(model.cost({ resolution: resolution ?? null, seconds, audio: audio ?? false, images: all.length, references: pictures.length, inputSeconds: 0 }), model);
    return {
      makes: 'video', source: 'model', model: model.id, ...cost, words: [o.prompt], ownServer: false,
      work: async (id) => videoWork({
        model: model.id, zdr: model.keepsNothing, prompt: o.prompt, seconds: talks ? undefined : seconds, aspect, resolution, audio,
        firstFrame: first ? await pictureUrl(first) : undefined, lastFrame: last ? await pictureUrl(last) : undefined,
        references: [
          ...(await Promise.all(pictures.map(async (p) => ({ type: 'image' as const, url: await pictureUrl(p) })))),
          ...(voice ? [{ type: 'audio' as const, url: voice.url }] : []),
        ],
      })(id),
    };
  };

  const planChange = async (userId: string, o: ChangeOrder): Promise<Plan> => {
    const model = await find('video', o.model, DEFAULT_MODELS[o.how]);
    const source = await owned(userId, o.video, ['video']);
    const able = o.how === 'sharpen' ? model.upscales : model.takes.includes('video') && !model.upscales && (model.tasks.includes(o.how) || (o.how === 'edit' && model.needs.includes('video')));
    if (!able) throw new OrderProblem(`${model.name} can’t ${o.how} a video. list_models shows which ones can.`);
    const length = Math.ceil(source.info.seconds ?? 0);
    const seconds = o.how === 'extend' ? (o.seconds ?? EXTEND_SECONDS) : length;
    const resolution = oneOf('resolution', o.resolution, model.resolutions, model) ?? ['720p', '1080p'].find((r) => model.resolutions.includes(r));
    // An upscaler's bill follows the size it ends at, which is twice the source.
    const [w, h] = [source.info.width ?? 0, source.info.height ?? 0];
    const doubled = Math.min(w, h) * 2 <= 1088 ? '1080p' : Math.min(w, h) * 2 <= 1440 ? '2K' : '4K';
    const cost = priced(model.cost({ resolution: o.how === 'sharpen' ? doubled : (resolution ?? null), seconds, audio: model.audio, images: 0, inputSeconds: length }), model);
    return {
      makes: 'video', source: 'model', model: model.id, ...cost, words: [o.prompt], ownServer: false,
      work: videoWork({
        model: model.id, zdr: model.keepsNothing, prompt: o.how === 'sharpen' ? undefined : o.prompt, resolution, task: model.tasks.includes(o.how) ? o.how : undefined,
        seconds: o.how === 'extend' ? seconds : undefined, references: [{ type: 'video', url: source.url }],
      }),
    };
  };

  const planVoice = async (o: VoiceOrder): Promise<Plan> => {
    const model = await find('voice', o.model);
    const voice = oneOf('voice', o.voice, model.voices, model) ?? model.voices[0];
    const cost = priced(model.cost(o.text), model);
    return {
      makes: 'voice', source: 'model', model: model.id, ...cost, words: [o.text, ...(o.style ? [o.style] : [])], ownServer: false,
      work: async () => keepMade(await maker.voice({ model: model.id, zdr: model.keepsNothing, text: o.text, voice, style: o.style, speed: o.speed })),
    };
  };

  const planSong = async (o: SongOrder): Promise<Plan> => {
    const model = await find('song', o.model);
    return {
      makes: 'song', source: 'model', model: model.id, ...priced(model.cost(), model), words: [o.prompt], ownServer: false,
      work: async () => keepMade(await maker.song({ model: model.id, zdr: model.keepsNothing, prompt: o.prompt })),
    };
  };

  const hearWith = (model: ListenModel) => async (sound: string, language?: string) =>
    media.withWork(async (work) => {
      const small = path.join(work, 'words.mp3');
      await ffmpeg([...input(sound), '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', small]);
      return maker.listen({ model: model.id, zdr: model.keepsNothing, audio: await readFile(small), format: 'mp3', language });
    });

  const planEdit = async (userId: string, o: EditOrder): Promise<Plan> => {
    if (o.clips.length === 0 || o.clips.length > MAX_CLIPS) throw new OrderProblem(`An edit takes 1 to ${MAX_CLIPS} clips.`);
    const clips: EditClip[] = await Promise.all(o.clips.map(async (c) => {
      const item = await owned(userId, c.id, ['video', 'image']);
      const clip: EditClip = { ...c, path: item.path, info: item.info, still: item.type === 'image' };
      if (clipSeconds(clip) <= 0) throw new OrderProblem(`The part chosen from ${c.id} is empty. That clip is ${(item.info.seconds ?? 0).toFixed(1)} seconds long.`);
      return clip;
    }));
    const voice = o.voiceover ? await owned(userId, o.voiceover.id, ['audio']) : null;
    const music = o.music ? await owned(userId, o.music.id, ['audio']) : null;
    const plan: EditPlan = {
      clips, shape: o.shape ?? shapeOf(clips[0].info), size: o.size ?? '1080p', fit: o.fit ?? 'fill', join: o.join ?? 'cut',
      voiceover: voice ? { path: voice.path, info: voice.info, start: o.voiceover?.start ?? 0 } : null,
      music: music ? { path: music.path, volume: o.music?.volume ?? DEFAULT_MUSIC_VOLUME } : null,
      captions: o.captions ?? null,
    };
    const seconds = editSeconds(plan);
    if (seconds > MAX_EDIT_SECONDS) throw new OrderProblem(`An edit can be up to ${MAX_EDIT_SECONDS / 60} minutes long.`);
    // Cutting is free. Only captions written by ear use a model.
    const ear = o.captions === 'auto' ? await find('listen', undefined) : null;
    const cost = ear ? priced(ear.cost(seconds), ear) : { costUsd: 0, credits: 0 };
    const hear = async (sound: string) => {
      if (!ear) return [];
      const lines = captionsFrom((await hearWith(ear)(sound)).words);
      if (lines.length === 0) throw new OrderProblem(PROBLEMS.captions);
      return lines;
    };
    return {
      makes: 'video', source: 'editor', model: null, ...cost, words: Array.isArray(o.captions) ? [o.captions.map((c) => c.text).join('\n')] : [], ownServer: true,
      work: () => inLine(() => media.withWork(async (work) => ({ saved: await media.keep(await renderEdit(plan, work, hear)), costUsd: null }))),
    };
  };

  const LAST_FRAME = 0.05;
  const planStill = async (userId: string, o: StillOrder): Promise<Plan> => {
    const source = await owned(userId, o.video, ['video']);
    const length = source.info.seconds ?? 0;
    const at = o.at === 'end' ? Math.max(0, length - LAST_FRAME) : o.at;
    if (at > length) throw new OrderProblem(`That video is ${length.toFixed(1)} seconds long.`);
    return {
      makes: 'image', source: 'editor', model: null, costUsd: 0, credits: 0, words: [], ownServer: true,
      work: () => media.withWork(async (work) => {
        const out = path.join(work, 'still.png');
        // The very last frame can sit a little earlier than the length says, so "end" keeps the last one it meets.
        const from = o.at === 'end' ? ['-sseof', '-1', ...input(source.path), '-update', '1'] : ['-ss', String(at), ...input(source.path), '-frames:v', '1'];
        await ffmpeg([...from, out]);
        return { saved: await media.keep(out), costUsd: null };
      }),
    };
  };

  const planOf = (userId: string, o: Order): Promise<Plan> => {
    switch (o.kind) {
      case 'image': return planImage(userId, o);
      case 'video': return planVideo(userId, o);
      case 'change': return planChange(userId, o);
      case 'voice': return planVoice(o);
      case 'song': return planSong(o);
      case 'edit': return planEdit(userId, o);
      case 'still': return planStill(userId, o);
    }
  };

  // Chats show these words, and ChatGPT's directory allows no selling of credits and no link to a checkout.
  const tooFew = 'Something smaller or cheaper may fit. Credits are looked after in your Libertino account.';

  // ---- Making ----

  const problemOf = (error: unknown): string => {
    if (error instanceof OrderProblem) return error.message;
    if (error instanceof MakerError && error.refused) return PROBLEMS.refused;
    return PROBLEMS.provider;
  };

  // Makes one creation in the background. It always ends as done or as failed with the credits back.
  const run = (id: string, look: boolean, work: () => ReturnType<Work>) => {
    const task = (async () => {
      let saved: Saved | null = null;
      try {
        const made = await work();
        saved = made.saved;
        const info = await probe(saved.path);
        if (look) await checkFile(saved, info);
        await store.finish(id, { file: saved.file, mime: saved.type.mime, bytes: saved.bytes, seconds: info.seconds, width: info.width, height: info.height }, made.costUsd);
      } catch (error) {
        const code = error instanceof MakerError ? 'maker_failed' : error instanceof MediaError ? 'media_failed' : error instanceof OrderProblem ? 'turned_down' : 'studio_failed';
        deps.logger.error({ msg: 'studio', code });
        if (saved) await media.remove([saved.file]).catch(() => {});
        await store.fail(id, problemOf(error)).catch(() => deps.logger.error({ msg: 'studio', code: 'refund_failed' }));
      } finally {
        running.delete(id);
      }
    })();
    running.set(id, task);
  };

  const listening = async (userId: string, id: string, o: { model?: string; language?: string }) => {
    const model = await find('listen', o.model);
    const source = await owned(userId, id, ['audio', 'video']);
    if (!source.info.hasSound) throw new OrderProblem('That video has no sound.');
    return { model, source, ...priced(model.cost(source.info.seconds ?? 0), model) };
  };

  const begin = async (userId: string, plan: Pick<Plan, 'makes' | 'source' | 'model' | 'credits' | 'costUsd'>, id?: string) => {
    const started = await store.start({ id, userId, kind: plan.makes, source: plan.source, model: plan.model, credits: plan.credits, costUsd: plan.costUsd }, MAX_WORKING);
    if (started.ok) return started;
    throw new OrderProblem(started.reason === 'too_many'
      ? `${MAX_WORKING} creations are already being made. Please wait for one to finish.`
      : `This takes ${plan.credits} credits and there are ${started.credits} left. ${tooFew}`);
  };

  // Files people bring in cost disk space, so they come after a first purchase.
  const needsPurchase = async (userId: string) => {
    if (!(await store.hasPaid(userId))) throw new OrderProblem(`This opens up once credits have been added to your Libertino account.`);
  };

  const friendly = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof CatalogUnavailableError) throw new OrderProblem('The model list isn’t available right now. Please try again in a minute.');
      throw error;
    }
  };

  const take = async (userId: string, body: Buffer | NodeJS.ReadableStream): Promise<Creation> => {
    let saved: Saved | null = null;
    try {
      saved = await media.save(body as never, { maxBytes: MAX_UPLOAD_BYTES });
      const info = await probe(saved.path);
      await checkFile(saved, info);
      const { id } = await begin(userId, { makes: kindOfFile(saved.type), source: 'upload', model: null, credits: 0, costUsd: 0 });
      await store.finish(id, { file: saved.file, mime: saved.type.mime, bytes: saved.bytes, seconds: info.seconds, width: info.width, height: info.height }, null);
      return toCreation((await store.get(userId, id)) as CreationRow);
    } catch (error) {
      if (saved) await media.remove([saved.file]);
      if (error instanceof OrderProblem) throw error;
      if (error instanceof MediaError) throw new OrderProblem(error.message === 'file too big' ? `Files can be up to ${mb(MAX_UPLOAD_BYTES)} MB.` : PROBLEMS.file);
      if (error instanceof DownloadError) throw new OrderProblem('That link couldn’t be opened. It needs to be a public https link straight to the file.');
      throw error;
    }
  };

  return {
    async info(userId) {
      return { open: true, credits: await store.balance(userId), card: deps.card, crypto: deps.crypto, connectUrl: `${deps.apiUrl}/mcp` };
    },
    models: () => friendly(() => catalog.all()),
    quote: (userId, order) => friendly(async () => {
      const plan = await planOf(userId, order);
      return { model: plan.model, credits: plan.credits };
    }),
    start: (userId, order, id) => friendly(async () => {
      const known = id ? await store.get(userId, id) : null;
      if (known) return { creation: toCreation(known), creditsLeft: await store.balance(userId) };
      const plan = await planOf(userId, order);
      if (plan.ownServer) await needsPurchase(userId);
      const balance = await store.balance(userId);
      if (balance < plan.credits) throw new OrderProblem(`This takes ${plan.credits} credits and there are ${balance} left. ${tooFew}`);
      for (const words of plan.words) if (words.trim()) await check(words);
      const started = await begin(userId, plan, id);
      if (!started.again) run(started.id, plan.source === 'model', () => plan.work(started.id));
      return { creation: toCreation((await store.get(userId, started.id)) as CreationRow), creditsLeft: started.credits };
    }),
    async wait(userId, id, ms) {
      const row = await store.get(userId, id);
      if (!row) return null;
      const task = running.get(id);
      if (row.status !== 'working' || !task) return toCreation(row);
      await Promise.race([task, sleep(ms)]);
      const later = await store.get(userId, id);
      return later && toCreation(later);
    },
    async list(userId, options) {
      return (await store.list(userId, options)).map(toCreation);
    },
    async preview(userId, id) {
      const row = await store.get(userId, id);
      const file = row?.file && row.kind === 'image' ? media.pathOf(row.file) : null;
      if (!file) return null;
      try {
        return await media.withWork(async (work) => (await readFile(await smallPicture(file, null, CHECK_SIDE, work))).toString('base64'));
      } catch {
        return null;
      }
    },
    checkWords: (words) => check(words),
    async remove(userId, id) {
      const row = await store.get(userId, id);
      if (!row || row.status === 'working') return false;
      const file = await store.remove(userId, id);
      if (file) await media.remove([file]);
      return true;
    },
    async bring(userId, link) {
      await needsPurchase(userId);
      let body;
      try {
        body = await deps.download(link);
      } catch {
        throw new OrderProblem('That link couldn’t be opened. It needs to be a public https link straight to the file.');
      }
      return take(userId, body);
    },
    async upload(userId, body) {
      await needsPurchase(userId);
      return take(userId, body);
    },
    listen: (userId, id, o) => friendly(async () => {
      const { model, source, credits } = await listening(userId, id, o);
      // The words are the answer and are never stored, so there is no creation here, only the charge.
      const charge = await store.charge(userId, credits);
      if (!charge.ok) throw new OrderProblem(`This takes ${credits} credits and there are ${charge.credits} left. ${tooFew}`);
      try {
        const heard = await hearWith(model)(source.path, o.language);
        return { text: heard.text, words: heard.words, credits, creditsLeft: charge.credits };
      } catch (error) {
        deps.logger.error({ msg: 'studio', code: 'listen_failed' });
        await store.giveBack(userId, charge.ref, credits);
        throw new OrderProblem(`${problemOf(error)} The credits went back.`);
      }
    }),
    async resume() {
      await media.init();
      for (const row of await store.working()) {
        const job = row.providerJob;
        if (job) run(row.id, true, () => followVideo(job, deps.now().getTime()));
        else await store.fail(row.id, PROBLEMS.interrupted);
      }
    },
    async tidy() {
      await media.remove(await store.removeOld());
    },
  };
};
