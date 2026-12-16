import { it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { MAX_AUDIO_BYTES } from '@libertino/contracts';
import { createLogger } from './logger.js';
import { createTranscriber, TranscribeFailedError, type Transcriber } from './transcribe.js';
import { makeTestApp, testConfig as cfg, TEST_TOKEN, json, status } from '../test/fakes.js';

const AUDIO = new Uint8Array([1, 2, 3, 4]);
const SECRET_WORDS = 'my secret voice note';

const fakeTranscriber = (answer: string | 'fail' = SECRET_WORDS) => {
  const got: Blob[] = [];
  const t: Transcriber & { got: Blob[] } = {
    got,
    async transcribe(audio) {
      got.push(audio);
      if (answer === 'fail') throw new TranscribeFailedError();
      return answer;
    },
  };
  return t;
};

const allow = (ok = true) => ({ take: async () => ok });

const setup = (transcriber = fakeTranscriber(), voiceLimit = allow()) => {
  const out = new PassThrough();
  let log = '';
  out.on('data', (d) => (log += d));
  const app = makeTestApp({ transcriber, voiceLimit, logger: createLogger(out) });
  return { app, transcriber, log: () => log };
};

const post = (app: ReturnType<typeof makeTestApp>, body: BodyInit, type = 'audio/webm', token = TEST_TOKEN) =>
  app.request('/v1/transcribe', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body });

it('returns the words from a voice note, and never logs them', async () => {
  const { app, transcriber, log } = setup();
  const res = await post(app, AUDIO);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ text: SECRET_WORDS });
  expect(transcriber.got[0].type).toBe('audio/webm');
  expect(transcriber.got[0].size).toBe(AUDIO.length);
  expect(log()).not.toContain(SECRET_WORDS);
});

it('needs a login', async () => {
  expect((await post(setup().app, AUDIO, 'audio/webm', 'wrong')).status).toBe(401);
});

it('refuses non-audio, empty and oversized bodies', async () => {
  const { app, transcriber } = setup();
  expect((await post(app, AUDIO, 'text/plain')).status).toBe(415);
  expect((await post(app, new Uint8Array(0))).status).toBe(422);
  expect((await post(app, new Uint8Array(MAX_AUDIO_BYTES + 1))).status).toBe(413);
  expect(transcriber.got).toHaveLength(0);
});

it('answers 429 when the person sends too many voice notes', async () => {
  const res = await post(setup(fakeTranscriber(), allow(false)).app, AUDIO);
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({ error: 'rate_limited' });
});

it('answers 502 provider_failed when transcription fails', async () => {
  const res = await post(setup(fakeTranscriber('fail')).app, AUDIO);
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'provider_failed' });
});

it('sends the audio and model to DeepInfra and returns its text', async () => {
  const calls: { url: string; auth: string | null; form: FormData }[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), auth: new Headers(init.headers).get('authorization'), form: init.body as FormData });
    return json({ text: ' hello there ' })(undefined);
  }) as typeof fetch;
  const text = await createTranscriber(cfg, fetchImpl).transcribe(new Blob([AUDIO], { type: 'audio/webm' }));
  expect(text).toBe('hello there');
  expect(calls[0].url).toBe('https://api.deepinfra.com/v1/openai/audio/transcriptions');
  expect(calls[0].auth).toBe('Bearer test-deepinfra-key');
  expect(calls[0].form.get('model')).toBe('openai/whisper-large-v3-turbo');
  expect((calls[0].form.get('file') as File).name).toBe('voice.webm');
  expect([...calls[0].form.keys()].sort()).toEqual(['file', 'model']);
});

it('a DeepInfra error becomes TranscribeFailedError', async () => {
  const fetchImpl = (async () => status(500)(undefined)) as typeof fetch;
  await expect(createTranscriber(cfg, fetchImpl).transcribe(new Blob([AUDIO], { type: 'audio/webm' }))).rejects.toBeInstanceOf(TranscribeFailedError);
});
