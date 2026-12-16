import type { Handler } from 'hono';
import { MAX_AUDIO_BYTES } from '@libertino/contracts';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';
import type { Config } from './config.js';

// Voice notes become text through Whisper on DeepInfra. Nothing is stored and the words are never logged.

export type Transcriber = { transcribe(audio: Blob): Promise<string> };
export type VoiceLimiter = { take(userId: string): Promise<boolean> };

export class TranscribeFailedError extends Error {
  constructor(cause?: unknown) {
    super('transcription failed', { cause });
    this.name = 'TranscribeFailedError';
  }
}

const TRANSCRIBE_URL = 'https://api.deepinfra.com/v1/openai/audio/transcriptions';
const TRANSCRIBE_TIMEOUT_MS = 60_000;

const EXTENSIONS: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
const fileName = (type: string): string => `voice.${EXTENSIONS[type.split(';')[0]] ?? 'webm'}`;

export const createTranscriber = (config: Config, fetchImpl: typeof fetch = fetch): Transcriber => ({
  async transcribe(audio) {
    const form = new FormData();
    form.append('file', audio, fileName(audio.type));
    form.append('model', config.transcribeModel);
    try {
      const response = await fetchImpl(TRANSCRIBE_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.deepinfraApiKey}` },
        body: form,
        signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`transcriber answered ${response.status}`);
      const data = (await response.json()) as { text?: unknown };
      if (typeof data.text !== 'string') throw new Error('no text in answer');
      return data.text.trim();
    } catch (error) {
      throw new TranscribeFailedError(error);
    }
  },
});

export const createTranscribeRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const type = c.req.header('content-type') ?? '';
  if (!type.startsWith('audio/')) return c.json({ error: 'invalid_request' }, 415);
  const audio = await c.req.arrayBuffer();
  if (audio.byteLength === 0) return c.json({ error: 'invalid_request' }, 422);
  if (!(await deps.voiceLimit.take(c.get('userId')))) return c.json({ error: 'rate_limited' }, 429);
  try {
    const text = await deps.transcriber.transcribe(new Blob([audio], { type }));
    return c.json({ text });
  } catch {
    deps.logger.error({ msg: 'transcribe', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, 502);
  }
};
