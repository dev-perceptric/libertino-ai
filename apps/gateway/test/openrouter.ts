import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A stand-in for OpenRouter and fal: OpenRouter's real model lists (saved 2026-12-27, trimmed) and small real files made with ffmpeg.
// Tests never reach the real one, so they cost nothing.

const LISTS = JSON.parse(readFileSync(new URL('./openrouter.json', import.meta.url), 'utf8'));
const API = 'https://openrouter.ai/api/v1';
const FAL = 'https://queue.fal.run';
const FAL_JOB = `${FAL}/some/model/requests/f1`;

const made = (name: string, args: string[]): Buffer => {
  const folder = mkdtempSync(path.join(tmpdir(), 'libertino-sample-'));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, path.join(folder, name)]);
    return readFileSync(path.join(folder, name));
  } finally {
    rmSync(folder, { recursive: true });
  }
};

export const samples = () => ({
  picture: made('a.png', ['-f', 'lavfi', '-i', 'color=c=red:s=640x360', '-frames:v', '1']),
  video: made('a.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=24:d=2', '-f', 'lavfi', '-i', 'sine=f=300:d=2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest']),
  silent: made('a.webm', ['-f', 'lavfi', '-i', 'color=c=blue:s=360x640:r=24:d=1', '-c:v', 'libvpx', '-an']),
  voice: made('a.mp3', ['-f', 'lavfi', '-i', 'sine=f=500:d=3']),
  song: made('a.mp3', ['-f', 'lavfi', '-i', 'sine=f=200:d=1']),
});
export type Samples = ReturnType<typeof samples>;

export type Sent = { url: string; key: string | null; headers: Headers; body: any };

export const fakeOpenRouter = (files: Samples) => {
  const sent: Sent[] = [];
  const state = { failWith: 0, videoPolls: 1, videoFails: false, falAnswers: 200 };
  const json = (data: unknown) => Response.json(data);
  const list = (data: unknown) => json({ data });
  let polls = 0;

  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const at = url.replace(API, '');
    if (at === '/images/models') return list(LISTS.images);
    if (at === '/videos/models') return list(LISTS.videos);
    if (at === '/endpoints/zdr') return list(LISTS.zdr);
    const kind = /^\/models\?output_modalities=(\w+)$/.exec(at)?.[1];
    if (kind) return list(LISTS[kind]);
    const priced = /^\/images\/models\/(.+)\/endpoints$/.exec(at)?.[1];
    if (priced) return json({ endpoints: LISTS.imagePrices[priced] });

    const headers = new Headers(init.headers);
    sent.push({ url, key: headers.get('authorization'), headers, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (state.failWith && init.method === 'POST') return new Response('{"error":"no"}', { status: state.failWith });
    if (at === '/images') return json({ data: [{ b64_json: files.picture.toString('base64') }], usage: { cost: 0.0339 } });
    if (at === '/videos') { polls = 0; return json({ id: 'v1', polling_url: `${API}/videos/v1`, status: 'pending' }); }
    if (at === '/videos/v1') {
      polls += 1;
      if (polls < state.videoPolls) return json({ id: 'v1', status: 'in_progress' });
      return json(state.videoFails ? { id: 'v1', status: 'failed' } : { id: 'v1', status: 'completed', unsigned_urls: ['https://files.example/v1.mp4'], usage: { cost: 0.2 } });
    }
    if (url === FAL_JOB) return state.falAnswers === 200 ? json({ video: { url: 'https://files.example/v1.mp4' } }) : new Response('{"detail":"no"}', { status: state.falAnswers });
    if (url === `${FAL_JOB}/status`) { polls += 1; return json({ status: polls < state.videoPolls ? 'IN_PROGRESS' : 'COMPLETED' }); }
    if (url.startsWith(`${FAL}/`) && init.method === 'POST') { polls = 0; return json({ request_id: 'f1', status: 'IN_QUEUE', response_url: FAL_JOB, status_url: `${FAL_JOB}/status` }); }
    if (url === 'https://files.example/v1.mp4') return new Response(new Uint8Array(files.video));
    if (at === '/audio/speech') return new Response(new Uint8Array(files.voice), { headers: { 'content-type': 'audio/mpeg' } });
    if (at === '/chat/completions') {
      const whole = files.song.toString('base64');
      const middle = Math.floor(whole.length / 8) * 4;
      const parts = [whole.slice(0, middle), whole.slice(middle)].map((data) => `data: ${JSON.stringify({ choices: [{ delta: { audio: { data } } }] })}\n\n`);
      return new Response(`${parts.join('')}data: {"choices":[],"usage":{"cost":0.1}}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    }
    if (at === '/audio/transcriptions') return json({ text: 'Hello there', words: [{ word: 'Hello', start: 0.1, end: 0.5 }, { word: 'there.', start: 0.6, end: 1 }] });
    throw new Error(`unexpected call to ${url}`);
  }) as typeof globalThis.fetch;

  return { fetch, sent, state };
};
