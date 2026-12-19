import type {
  CodesRequest,
  CodesResponse,
  DocumentEvent,
  DocumentRequest,
  EmLevel,
  EmRequest,
  EmResponse,
  LearnRequest,
  LearnResponse,
  NoteEditRequest,
  PrevisitRequest,
  FormFillRequest,
  FormFillResponse,
  IcdCode,
  NoteEvent, NoteRequest, ScribeBilling, ScribeCheckoutRequest, ScribeUsage, TeamInfo } from '@libertino/contracts';

// Calls to the gateway's scribe routes. The scribe session cookie rides along with every call.

const gateway = (path: string) => `${process.env.NEXT_PUBLIC_GATEWAY_URL}${path}`;
const TOO_MANY = 429;

export class ScribeApiError extends Error {
  constructor(
    readonly code:
      | 'unauthorized'
      | 'quota_exceeded'
      | 'rate_limited'
      | 'provider_failed'
      | 'network'
      | 'invalid_request'
      | 'billing_unavailable'
      | 'already_subscribed'
      | 'no_seats'
      | 'not_team_owner',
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
  const known = ['invalid_request', 'billing_unavailable', 'already_subscribed', 'no_seats', 'not_team_owner'] as const;
  const match = known.find((code) => code === body.error);
  if (match) return new ScribeApiError(match);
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

const getJson = async <T>(path: string): Promise<T> => {
  const res = await call(path);
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
};

const postJson = async <T>(path: string, body: unknown): Promise<T> => {
  const res = await call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
};

// ICD-10-CM codes for a finished note, each checked against the CMS list by the gateway.
export const suggestCodes = async (request: CodesRequest): Promise<IcdCode[]> => (await postJson<CodesResponse>('/scribe/codes', request)).codes;
export const searchCodes = async (query: string): Promise<IcdCode[]> =>
  (await getJson<CodesResponse>(`/scribe/codes/search?q=${encodeURIComponent(query)}`)).codes;

export const getBilling = () => getJson<ScribeBilling>('/scribe/billing');

// Each returns a Stripe page to send the browser to.
export const startCheckout = async (request: ScribeCheckoutRequest) => (await postJson<{ url: string }>('/scribe/billing/checkout', request)).url;
export const openBillingPortal = async () => (await postJson<{ url: string }>('/scribe/billing/portal', {})).url;

export const getTeam = () => getJson<TeamInfo>('/scribe/team');
export const addTeamMember = (email: string) => postJson<TeamInfo>('/scribe/team/members', { email });
export const removeTeamMember = (email: string) => postJson<TeamInfo>('/scribe/team/members/remove', { email });

// Turns server-sent event text into events. Returns the events and whatever partial text is left over.
export const readEvents = <E = NoteEvent>(buffer: string): { events: E[]; rest: string } => {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events = blocks
    .map((block) => block.split('\n').find((line) => line.startsWith('data: ')))
    .filter((line): line is string => Boolean(line))
    .map((line) => JSON.parse(line.slice('data: '.length)) as E);
  return { events, rest };
};

type StreamEvent = { type: 'text'; text: string } | { type: 'done' } | { type: 'error' };

// Posts a request and reads its event stream: hands each piece of text to onText and resolves with the final
// "done" event.
const streamText = async <E extends StreamEvent>(path: string, body: unknown, onText: (text: string) => void, signal?: AbortSignal): Promise<E> => {
  const res = await call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw await failure(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  const pump = async (): Promise<E> => {
    const { value, done } = await reader.read();
    if (done) throw new ScribeApiError('network');
    const { events, rest } = readEvents<E>(buffer + value);
    buffer = rest;
    const end = events.reduce<E | null>((found, event) => {
      if (found) return found;
      if (event.type === 'text') onText(event.text);
      return event.type === 'text' ? null : event;
    }, null);
    if (end?.type === 'done') return end;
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

// Streams a letter written from the visit note.
export const writeDocument = async (request: DocumentRequest, onText: (text: string) => void, signal?: AbortSignal): Promise<void> => {
  await streamText<DocumentEvent>('/scribe/document', request, onText, signal);
};

// Values for a PDF form's fields. Only the field names go to the server; the PDF stays here.
export const fillForm = async (request: FormFillRequest) => (await postJson<FormFillResponse>('/scribe/form-fill', request)).values;

// Streams the note. Calls onText with each new piece and resolves with the month's count when it's done.
export const writeNote = async (
  request: NoteRequest,
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<{ used: number; limit: number | null }> => {
  const done = await streamText<NoteEvent>('/scribe/note', request, onText, signal);
  return done.type === 'done' ? { used: done.used, limit: done.limit } : { used: 0, limit: null };
};

// Streams the whole note back with the asked-for change made.
export const editNote = async (request: NoteEditRequest, onText: (text: string) => void, signal?: AbortSignal): Promise<void> => {
  await streamText<DocumentEvent>('/scribe/edit', request, onText, signal);
};

// Short preferences learned from the clinician's edits to a note.
export const learnFromEdits = async (request: LearnRequest): Promise<string[]> => (await postJson<LearnResponse>('/scribe/learn', request)).preferences;

// Streams a summary of a returning patient's earlier visits.
export const writePrevisit = async (request: PrevisitRequest, onText: (text: string) => void, signal?: AbortSignal): Promise<void> => {
  await streamText<DocumentEvent>('/scribe/previsit', request, onText, signal);
};

// The visit's E/M level, checked against the codes for its kind of patient.
export const suggestEm = async (request: EmRequest): Promise<EmLevel | null> => (await postJson<EmResponse>('/scribe/em', request)).em;
