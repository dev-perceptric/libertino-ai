import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { CreationKind } from '@libertino/contracts';

// Finished files on disk, and the ffmpeg calls that measure, check and cut them. A file's name is 32 random bytes, so
// its link can't be guessed.

export type FileType = { mime: string; ext: string; kind: 'image' | 'video' | 'audio'; format: string };

const TYPES: { is: (head: Buffer) => boolean; type: FileType }[] = [
  { is: (h) => h.subarray(1, 4).toString('latin1') === 'PNG', type: { mime: 'image/png', ext: 'png', kind: 'image', format: 'png_pipe' } },
  { is: (h) => h.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), type: { mime: 'image/jpeg', ext: 'jpg', kind: 'image', format: 'jpeg_pipe' } },
  { is: (h) => h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP', type: { mime: 'image/webp', ext: 'webp', kind: 'image', format: 'webp_pipe' } },
  { is: (h) => h.subarray(0, 3).toString('latin1') === 'GIF', type: { mime: 'image/gif', ext: 'gif', kind: 'image', format: 'gif' } },
  { is: (h) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(h.toString('utf8')), type: { mime: 'image/svg+xml', ext: 'svg', kind: 'image', format: 'svg_pipe' } },
  { is: (h) => h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WAVE', type: { mime: 'audio/wav', ext: 'wav', kind: 'audio', format: 'wav' } },
  { is: (h) => h.subarray(4, 8).toString('latin1') === 'ftyp' && h.subarray(8, 11).toString('latin1') === 'M4A', type: { mime: 'audio/mp4', ext: 'm4a', kind: 'audio', format: 'mov' } },
  { is: (h) => h.subarray(4, 8).toString('latin1') === 'ftyp', type: { mime: 'video/mp4', ext: 'mp4', kind: 'video', format: 'mov' } },
  { is: (h) => h.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), type: { mime: 'video/webm', ext: 'webm', kind: 'video', format: 'matroska' } },
  { is: (h) => h.subarray(0, 4).toString('latin1') === 'OggS', type: { mime: 'audio/ogg', ext: 'ogg', kind: 'audio', format: 'ogg' } },
  { is: (h) => h.subarray(0, 4).toString('latin1') === 'fLaC', type: { mime: 'audio/flac', ext: 'flac', kind: 'audio', format: 'flac' } },
  { is: (h) => h.subarray(0, 3).toString('latin1') === 'ID3' || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0), type: { mime: 'audio/mpeg', ext: 'mp3', kind: 'audio', format: 'mp3' } },
];
const HEAD_BYTES = 1024;

// The type comes from the file's own bytes, never from what a server or a person calls it.
export const sniff = (head: Buffer): FileType | null => TYPES.find(({ is }) => is(head))?.type ?? null;

export class MediaError extends Error {}

const EXT_TYPES = new Map(TYPES.map(({ type }) => [type.ext, type]));
export const typeOfName = (name: string): FileType | null => EXT_TYPES.get(path.extname(name).slice(1)) ?? null;

export type MediaInfo = { seconds: number | null; width: number | null; height: number | null; hasSound: boolean; hasPicture: boolean };

const NAME = /^[0-9a-f]{64}\.[a-z0-9]{2,4}$/;
const NAME_BYTES = 32;
const TOOL_TIMEOUT_MS = 60_000;
const ERROR_CHARS = 2000;

// ffmpeg may only read local files, so a crafted file can't make it open a web address.
const LOCAL_ONLY = ['-protocol_whitelist', 'file,pipe'];
export const input = (file: string): string[] => {
  const type = typeOfName(file);
  return [...LOCAL_ONLY, ...(type ? ['-f', type.format] : []), '-i', file];
};

const run = (command: string, args: string[], timeoutMs: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let [out, err] = ['', ''];
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { err = (err + chunk.toString('utf8')).slice(-ERROR_CHARS); });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); reject(new MediaError(`${command} did not start`, { cause: error })); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new MediaError(`${command} failed`, { cause: err }));
    });
  });

export const ffmpeg = (args: string[], timeoutMs = TOOL_TIMEOUT_MS): Promise<string> =>
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], timeoutMs);

type Probe = { streams?: { codec_type?: string; width?: number; height?: number; duration?: string; side_data_list?: { rotation?: number }[] }[]; format?: { duration?: string } };
const QUARTER_TURN = 90;
const HALF_TURN = 180;

export const probe = async (file: string): Promise<MediaInfo> => {
  const out = await run('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', ...input(file)], TOOL_TIMEOUT_MS);
  const data = JSON.parse(out) as Probe;
  const picture = data.streams?.find((s) => s.codec_type === 'video');
  const still = typeOfName(file)?.kind === 'image';
  const length = Number(data.format?.duration ?? data.streams?.[0]?.duration);
  const turned = Math.abs(picture?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % HALF_TURN === QUARTER_TURN;
  const [width, height] = [picture?.width ?? null, picture?.height ?? null];
  return {
    seconds: still || !Number.isFinite(length) ? null : length,
    width: turned ? height : width,
    height: turned ? width : height,
    hasSound: Boolean(data.streams?.some((s) => s.codec_type === 'audio')),
    hasPicture: Boolean(picture),
  };
};

const PCM_RATE = '24000';

// A small JPEG of a picture, or of one moment in a video.
export const smallPicture = async (file: string, at: number | null, longSide: number, work: string): Promise<string> => {
  const out = path.join(work, `${randomBytes(8).toString('hex')}.jpg`);
  const size = `scale='min(${longSide},iw)':'min(${longSide},ih)':force_original_aspect_ratio=decrease`;
  await ffmpeg([...(at === null ? [] : ['-ss', at.toFixed(3)]), ...input(file), '-frames:v', '1', '-vf', size, '-q:v', '4', out]);
  if (!(await stat(out).catch(() => null))) throw new MediaError('no picture came out');
  return out;
};

export const dataUrl = async (file: string): Promise<string> => {
  const handle = await open(file);
  try {
    return `data:${typeOfName(file)?.mime ?? 'application/octet-stream'};base64,${(await handle.readFile()).toString('base64')}`;
  } finally {
    await handle.close();
  }
};

export type Saved = { file: string; path: string; type: FileType; bytes: number };

export type Media = {
  dir: string;
  // A folder for one piece of work, deleted when the work ends.
  withWork<T>(work: (dir: string) => Promise<T>): Promise<T>;
  // Streams a download to disk and names it by what it really is.
  save(source: Readable | Buffer, options: { maxBytes: number; pcm?: boolean }): Promise<Saved>;
  keep(file: string): Promise<Saved>;
  pathOf(name: string): string | null;
  remove(names: string[]): Promise<void>;
  init(): Promise<void>;
};

export const createMedia = (dir: string): Media => {
  const temporary = path.join(dir, 'tmp');

  const keep = async (file: string): Promise<Saved> => {
    const handle = await open(file);
    const head = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(head, 0, HEAD_BYTES, 0).finally(() => handle.close());
    const type = sniff(head.subarray(0, bytesRead));
    if (!type) throw new MediaError('unknown kind of file');
    const name = `${randomBytes(NAME_BYTES).toString('hex')}.${type.ext}`;
    const target = path.join(dir, name);
    await rename(file, target);
    return { file: name, path: target, type, bytes: (await stat(target)).size };
  };

  const withWork: Media['withWork'] = async (work) => {
    const folder = await mkdtemp(path.join(temporary, 'w-'));
    try {
      return await work(folder);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };

  return {
    dir,
    withWork,
    keep,
    save: (source, { maxBytes, pcm }) => withWork(async (folder) => {
      const raw = path.join(folder, 'download');
      let bytes = 0;
      const cap = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          bytes += chunk.length;
          done(bytes > maxBytes ? new MediaError('file too big') : null, chunk);
        },
      });
      const body = Buffer.isBuffer(source) ? (async function* () { yield source; })() : source;
      await pipeline(body, cap, createWriteStream(raw));
      if (!pcm) return keep(raw);
      // Raw sound has no header, so give it one.
      const wav = path.join(folder, 'sound.wav');
      await ffmpeg([...LOCAL_ONLY, '-f', 's16le', '-ar', PCM_RATE, '-ac', '1', '-i', raw, wav]);
      return keep(wav);
    }),
    pathOf: (name) => (NAME.test(name) && typeOfName(name) ? path.join(dir, name) : null),
    async remove(names) {
      await Promise.all(names.filter((name) => NAME.test(name)).map((name) => rm(path.join(dir, name), { force: true })));
    },
    async init() {
      await mkdir(temporary, { recursive: true });
      // Work cut short by a restart leaves folders behind.
      for (const entry of await readdir(temporary)) await rm(path.join(temporary, entry), { recursive: true, force: true });
    },
  };
};

export const kindOfFile = (type: FileType): CreationKind => (type.kind === 'audio' ? 'voice' : type.kind);
