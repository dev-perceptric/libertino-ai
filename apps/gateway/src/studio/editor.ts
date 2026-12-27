import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ffmpeg, input, probe, type MediaInfo } from './media.js';

// The video editor. It cuts, joins and reshapes clips and pictures, lays a voiceover and music over them, and writes
// captions. It runs on our own server with ffmpeg and never sends anything to a model.

export const SHAPES = ['16:9', '9:16', '1:1', '4:5'] as const;
export type Shape = (typeof SHAPES)[number];
export const JOINS = ['cut', 'crossfade', 'fade'] as const;
export const EDIT_SIZES = ['720p', '1080p'] as const;

export type Caption = { from: number; to: number; text: string };
export type EditClip = { path: string; info: MediaInfo; still: boolean; from?: number; to?: number; seconds?: number; speed?: number; mute?: boolean };
export type EditPlan = {
  clips: EditClip[];
  shape: Shape;
  size: (typeof EDIT_SIZES)[number];
  // "fill" crops to the shape, "whole" keeps everything and adds bars.
  fit: 'fill' | 'whole';
  join: (typeof JOINS)[number];
  voiceover: { path: string; info: MediaInfo; start: number } | null;
  music: { path: string; volume: number } | null;
  captions: Caption[] | 'auto' | null;
};

export type Hear = (sound: string) => Promise<Caption[]>;

export const MAX_CLIPS = 20;
export const MAX_EDIT_SECONDS = 600;
export const STILL_SECONDS = 4;
export const DEFAULT_MUSIC_VOLUME = 0.35;

const FPS = 30;
const CROSSFADE_SECONDS = 0.5;
const FADE_SECONDS = 0.3;
const MUSIC_FADE_SECONDS = 1.5;
const RENDER_TIMEOUT_MS = 20 * 60_000;
// The server also answers everyone else, so ffmpeg gets two threads.
const THREADS = ['-threads', '2', '-filter_threads', '2'];
const SOUND = 'aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';

const FRAME: Record<Shape, [number, number]> = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350] };
const SMALLER = 720 / 1080;
const even = (n: number): number => Math.round(n / 2) * 2;
export const frameOf = (shape: Shape, size: EditPlan['size']): [number, number] => {
  const [w, h] = FRAME[shape];
  return size === '1080p' ? [w, h] : [even(w * SMALLER), even(h * SMALLER)];
};

const nearestShape = (ratio: number): Shape =>
  [...SHAPES].sort((a, b) => Math.abs(Math.log(FRAME[a][0] / FRAME[a][1] / ratio)) - Math.abs(Math.log(FRAME[b][0] / FRAME[b][1] / ratio)))[0];
export const shapeOf = (info: MediaInfo): Shape => nearestShape((info.width ?? 16) / (info.height ?? 9));

// How long a clip runs once cut and sped up.
export const clipSeconds = (clip: EditClip): number => {
  if (clip.still) return clip.seconds ?? STILL_SECONDS;
  const end = Math.min(clip.to ?? Infinity, clip.info.seconds ?? 0);
  return (end - (clip.from ?? 0)) / (clip.speed ?? 1);
};

const overlap = (lengths: number[]): number => Math.min(CROSSFADE_SECONDS, ...lengths.map((l) => l / 3));

export const editSeconds = (plan: Pick<EditPlan, 'clips' | 'join' | 'voiceover'>): number => {
  const lengths = plan.clips.map(clipSeconds);
  const joined = lengths.reduce((sum, l) => sum + l, 0) - (plan.join === 'crossfade' ? overlap(lengths) * (lengths.length - 1) : 0);
  const voice = plan.voiceover ? plan.voiceover.start + (plan.voiceover.info.seconds ?? 0) : 0;
  return Math.max(joined, voice);
};

// Every clip becomes the same size, frame rate and sound format, so they can be joined.
const prepare = async (clip: EditClip, plan: EditPlan, out: string): Promise<void> => {
  const [w, h] = frameOf(plan.shape, plan.size);
  const length = clipSeconds(clip);
  const speed = clip.speed ?? 1;
  const fitted = plan.fit === 'fill'
    ? `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`
    : `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`;
  const fades = plan.join === 'fade' ? { v: `,fade=t=in:d=${FADE_SECONDS},fade=t=out:st=${Math.max(0, length - FADE_SECONDS)}:d=${FADE_SECONDS}`, a: `,afade=t=in:d=${FADE_SECONDS},afade=t=out:st=${Math.max(0, length - FADE_SECONDS)}:d=${FADE_SECONDS}` } : { v: '', a: '' };
  const source = clip.still ? ['-loop', '1', '-framerate', String(FPS), ...input(clip.path)] : ['-ss', String(clip.from ?? 0), ...input(clip.path)];
  const own = !clip.still && !clip.mute && clip.info.hasSound;
  const video = `[0:v:0]setpts=(PTS-STARTPTS)/${speed},fps=${FPS},${fitted},setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=1${fades.v}[v]`;
  const audio = own ? `[0:a:0]asetpts=PTS-STARTPTS,atempo=${speed},${SOUND},apad${fades.a}[a]` : `[1:a]${SOUND}[a]`;
  await ffmpeg([
    ...source, ...(own ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']), '-filter_complex', `${video};${audio}`, '-map', '[v]', '-map', '[a]', '-t', length.toFixed(3),
    ...THREADS, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-c:a', 'pcm_s16le', out,
  ], RENDER_TIMEOUT_MS);
};

const join = async (parts: string[], plan: EditPlan, work: string): Promise<string> => {
  if (parts.length === 1) return parts[0];
  const out = path.join(work, 'joined.mov');
  if (plan.join !== 'crossfade') {
    const list = path.join(work, 'parts.txt');
    await writeFile(list, parts.map((part) => `file '${part}'`).join('\n'));
    await ffmpeg(['-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], RENDER_TIMEOUT_MS);
    return out;
  }
  // Two at a time, so a long edit never holds every clip in memory at once.
  const lengths = plan.clips.map(clipSeconds);
  const shared = overlap(lengths);
  let [current, seconds] = [parts[0], lengths[0]];
  for (let i = 1; i < parts.length; i++) {
    const next = path.join(work, `joined-${i}.mov`);
    await ffmpeg([
      ...input(current), ...input(parts[i]),
      '-filter_complex', `[0:v][1:v]xfade=duration=${shared}:offset=${(seconds - shared).toFixed(3)},format=yuv420p[v];[0:a][1:a]acrossfade=d=${shared}[a]`,
      '-map', '[v]', '-map', '[a]', ...THREADS, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-c:a', 'pcm_s16le', next,
    ], RENDER_TIMEOUT_MS);
    [current, seconds] = [next, seconds + lengths[i] - shared];
  }
  return current;
};

// ---- Captions ----

const stamp = (seconds: number): string => {
  const cs = Math.round(Math.max(0, seconds) * 100);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(cs / 360000)}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`;
};

// Braces and backslashes are commands in a caption file, so they are taken out of the words.
const plain = (text: string): string => text.replace(/[{}\\]/g, '').replace(/\s*\n\s*/g, ' ').trim();

export const captionFile = (captions: Caption[], [w, h]: [number, number]): string => {
  const tall = h > w;
  const size = Math.round(tall ? w * 0.072 : h * 0.056);
  const lift = Math.round(h * (tall ? 0.2 : 0.07));
  const side = Math.round(w * 0.08);
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${w}`, `PlayResY: ${h}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
    `Style: Words,Noto Sans,${size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(size / 14))},1,2,${side},${side},${lift},1`, '',
    '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
    ...captions.filter((c) => plain(c.text)).map((c) => `Dialogue: 0,${stamp(c.from)},${stamp(c.to)},Words,,0,0,0,,${plain(c.text)}`), '',
  ].join('\n');
};

const LINE_WORDS = 6;
const LINE_LETTERS = 28;
const PAUSE_SECONDS = 0.6;

// Heard words become short lines that change with the voice.
export const captionsFrom = (words: { start: number; end: number; text: string }[]): Caption[] => {
  const lines: Caption[] = [];
  let count = 0;
  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const last = lines.at(-1);
    const fits = last && count < LINE_WORDS && last.text.length + text.length < LINE_LETTERS && word.start - last.to < PAUSE_SECONDS && !/[.!?。！？]$/.test(last.text);
    if (fits) {
      last.text += ` ${text}`;
      last.to = word.end;
      count += 1;
    } else {
      lines.push({ from: word.start, to: word.end, text });
      count = 1;
    }
  }
  return lines;
};

// ---- The whole edit ----

export const renderEdit = async (plan: EditPlan, work: string, hear: Hear): Promise<string> => {
  const parts: string[] = [];
  for (const [i, clip] of plan.clips.entries()) {
    const out = path.join(work, `part-${i}.mov`);
    await prepare(clip, plan, out);
    parts.push(out);
  }
  const joined = await join(parts, plan, work);
  const picture = (await probe(joined)).seconds ?? 0;
  const total = Math.max(picture, plan.voiceover ? plan.voiceover.start + (plan.voiceover.info.seconds ?? 0) : 0);

  // Everything but the music: what captions listen to, and what the music makes room for.
  const speech = path.join(work, 'speech.wav');
  const delay = Math.round((plan.voiceover?.start ?? 0) * 1000);
  await ffmpeg([
    ...input(joined), ...(plan.voiceover ? input(plan.voiceover.path) : []), '-filter_complex',
    plan.voiceover ? `[1:a:0]${SOUND},adelay=${delay}|${delay},apad[voice];[0:a]apad[own];[own][voice]amix=inputs=2:normalize=0[a]` : '[0:a]apad[a]',
    '-map', '[a]', '-t', total.toFixed(3), '-c:a', 'pcm_s16le', speech,
  ], RENDER_TIMEOUT_MS);

  const captions = plan.captions === 'auto' ? await hear(speech) : plan.captions;
  const words = path.join(work, 'words.ass');
  if (captions) await writeFile(words, captionFile(captions, frameOf(plan.shape, plan.size)));

  const out = path.join(work, 'edit.mp4');
  const video = `[0:v]tpad=stop_mode=clone:stop_duration=${Math.max(0, total - picture).toFixed(3)}${captions ? `,ass=${words}` : ''},format=yuv420p[v]`;
  const fadeAt = Math.max(0, total - MUSIC_FADE_SECONDS).toFixed(3);
  const audio = plan.music
    ? `[1:a]asplit[say][key];[2:a:0]${SOUND},volume=${plan.music.volume},afade=t=out:st=${fadeAt}:d=${MUSIC_FADE_SECONDS}[tune];`
      + '[tune][key]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=400[low];[say][low]amix=inputs=2:normalize=0,alimiter=limit=0.95[a]'
    : '[1:a]alimiter=limit=0.95[a]';
  await ffmpeg([
    ...input(joined), ...input(speech), ...(plan.music ? ['-stream_loop', '-1', ...input(plan.music.path)] : []), '-filter_complex', `${video};${audio}`, '-map', '[v]', '-map', '[a]',
    '-t', total.toFixed(3), ...THREADS, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-map_metadata', '-1', out,
  ], RENDER_TIMEOUT_MS);
  return out;
};
