import type { NoteEvent, NoteRequest, ScribeUsage } from '@libertino/contracts';

// Calls to the gateway's scribe routes. The scribe session cookie rides along with every call.

const gateway = (path: string) => `${process.env.NEXT_PUBLIC_GATEWAY_URL}${path}`;
const TOO_MANY = 429;

export class ScribeApiError extends Error {
  constructor(
    readonly code: 'unauthorized' | 'quota_exceeded' | 'rate_limited' | 'provider_failed' | 'network' | 'invalid_request',
    readonly resetAt?: string,
  ) {
    super(code);
    this.name = 'ScribeApiError';
  }
}

const failure = async (res: Response): Promise<ScribeApiError> => {
  const body = (await res.json().catch(() => ({}))) as { error?: string; resetAt?: string };
  if (res.status === TOO_MANY) return new ScribeApiError(body.error === 'quota_exceeded' ? 'quota_exceeded' : 'rate_limited', body.resetAt);
  if (body.error === 'unauthorized') return new ScribeApiError('unauthorized');
  if (body.error === 'invalid_request') return new ScribeApiError('invalid_request');
  return new ScribeApiError('provider_failed');
};

const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
  try {
    return await fetch(gateway(path), { ...init, credentials: 'include' });
  } catch {
    throw new ScribeApiError('network');
  }
};

export const transcribeSegment = async (audio: Blob): Promise<string> => {
  const res = await call('/scribe/transcribe', { method: 'POST', headers: { 'Content-Type': audio.type || 'audio/webm' }, body: audio });
  if (!res.ok) throw await failure(res);
  const { text } = (await res.json()) as { text: string };
  return text;
};

export const getUsage = async (): Promise<ScribeUsage> => {
  const res = await call('/scribe/usage');
  if (!res.ok) throw await failure(res);
  return (await res.json()) as ScribeUsage;
};

// Turns server-sent event text into events. Returns the events and whatever partial text is left over.
export const readEvents = (buffer: string): { events: NoteEvent[]; rest: string } => {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events = blocks
    .map((block) => block.split('\n').find((line) => line.startsWith('data: ')))
    .filter((line): line is string => Boolean(line))
    .map((line) => JSON.parse(line.slice('data: '.length)) as NoteEvent);
  return { events, rest };
};

// Streams the note. Calls onText with each new piece and resolves with the month's count when it's done.
export const writeNote = async (
  request: NoteRequest,
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<{ used: number; limit: number }> => {
  const res = await call('/scribe/note', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  if (!res.ok || !res.body) throw await failure(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  const pump = async (): Promise<{ used: number; limit: number }> => {
    const { value, done } = await reader.read();
    if (done) throw new ScribeApiError('network');
    const { events, rest } = readEvents(buffer + value);
    buffer = rest;
    const end = events.reduce<NoteEvent | null>((found, event) => {
      if (found) return found;
      if (event.type === 'text') onText(event.text);
      return event.type === 'text' ? null : event;
    }, null);
    if (end?.type === 'done') return { used: end.used, limit: end.limit };
    if (end?.type === 'error') throw new ScribeApiError('provider_failed');
    return pump();
  };
  try {
    return await pump();
  } catch (error) {
    if (error instanceof ScribeApiError) throw error;
    throw new ScribeApiError('network');
  }
};
