import type { Handler, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { z } from 'zod';
import {
  MAX_BACKGROUND_CHARS,
  MAX_CLINICIAN_NOTES_CHARS,
  MAX_PREFERENCE_CHARS,
  MAX_PREFERENCES,
  MAX_SECTION_HINT,
  MAX_SECTION_TITLE,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATE_SECTIONS,
  MAX_SEGMENT_BYTES,
  MAX_TRANSCRIPT_CHARS,
  SCRIBE_FREE_NOTES_PER_MONTH,
  isNoteStyle,
  isSpecialty,
  type NoteEvent,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import { ProviderFailedError } from './router.js';
import { noteSystemPrompt, noteUserPrompt } from './scribe-prompts.js';

// Scribe visits. The browser sends each recorded part to /scribe/transcribe and gets its words back, then sends
// the whole transcript to /scribe/note and gets the note back as a stream. Nothing from a visit is stored or
// logged here: the only thing written down is how many notes an account wrote this month.

export type ScribeEnv = { Variables: { scribeUserId: string; scribeEmail: string; scribeName: string } };

const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_LARGE = 413;
const HTTP_UNSUPPORTED = 415;
const HTTP_INVALID = 422;
const HTTP_TOO_MANY = 429;
const HTTP_BAD_GATEWAY = 502;
const HTTP_UNAVAILABLE = 503;
// A long H&P runs to about 1,500 words.
const NOTE_MAX_TOKENS = 4_000;

// Checks the Better Auth session cookie. Only confirmed accounts get in.
export const requireScribeUser = (deps: Pick<AppDeps, 'scribeAuth'>): MiddlewareHandler<ScribeEnv> =>
  createMiddleware<ScribeEnv>(async (c, next) => {
    if (!deps.scribeAuth) return c.json({ error: 'unavailable' }, HTTP_UNAVAILABLE);
    const found = await deps.scribeAuth.api.getSession({ headers: c.req.raw.headers });
    if (!found?.user.emailVerified) return c.json({ error: 'unauthorized' }, HTTP_UNAUTHORIZED);
    c.set('scribeUserId', found.user.id);
    c.set('scribeEmail', found.user.email);
    c.set('scribeName', found.user.name);
    await next();
  });

// "2026-12": the month the Free plan's count belongs to, in UTC. It is the first 7 characters of an ISO date.
const MONTH_STAMP_LENGTH = 7;
const monthOf = (at: Date) => at.toISOString().slice(0, MONTH_STAMP_LENGTH);
const nextMonth = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)).toISOString();

export const createSegmentRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const type = c.req.header('content-type') ?? '';
  if (!type.startsWith('audio/')) return c.json({ error: 'invalid_request' }, HTTP_UNSUPPORTED);
  const audio = await c.req.arrayBuffer();
  if (audio.byteLength === 0) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (audio.byteLength > MAX_SEGMENT_BYTES) return c.json({ error: 'invalid_request' }, HTTP_TOO_LARGE);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);
  try {
    const text = await deps.transcriber.transcribe(new Blob([audio], { type }));
    return c.json({ text });
  } catch {
    deps.logger.error({ msg: 'scribe transcribe', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
};

// The month's note limit: a number on Free, null (no limit) on Pro or a Team seat.
const noteLimit = async (deps: AppDeps, userId: string, email: string): Promise<number | null> => {
  const { plan } = await deps.scribeBilling.plan(userId, email);
  return plan === 'free' ? SCRIBE_FREE_NOTES_PER_MONTH : null;
};

export const createUsageRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const at = deps.now();
  const userId = c.get('scribeUserId');
  const [used, limit] = await Promise.all([deps.noteCounts.count(userId, monthOf(at)), noteLimit(deps, userId, c.get('scribeEmail'))]);
  return c.json({ used, limit, resetsAt: nextMonth(at) });
};

// One line of plain text: no line breaks, and no "#" that could start a heading of its own.
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .transform((text) => text.replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('#', '').trim());

const TemplateSchema = z.object({
  name: oneLine(MAX_TEMPLATE_NAME),
  sections: z
    .array(z.object({ title: oneLine(MAX_SECTION_TITLE).refine((title) => title.length > 0), hint: oneLine(MAX_SECTION_HINT) }))
    .min(1)
    .max(MAX_TEMPLATE_SECTIONS),
});

const NoteRequestSchema = z.object({
  transcript: z.string().trim().min(1).max(MAX_TRANSCRIPT_CHARS),
  noteStyle: z.string().refine(isNoteStyle),
  specialty: z.string().refine(isSpecialty),
  clinicianNotes: z.string().max(MAX_CLINICIAN_NOTES_CHARS).optional(),
  template: TemplateSchema.optional(),
  preferences: z.array(oneLine(MAX_PREFERENCE_CHARS)).max(MAX_PREFERENCES).optional(),
  background: z.string().max(MAX_BACKGROUND_CHARS).optional(),
});

const send = async (stream: SSEStreamingApi, event: NoteEvent) => {
  if (stream.aborted || stream.closed) return;
  try {
    await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
  } catch {
    // The browser left; nothing more to deliver.
  }
};

// Hands each item of a stream to `each`, one at a time, in order.
export const drain = async <T>(items: AsyncIterator<T>, each: (item: T) => Promise<void>): Promise<void> => {
  const next = await items.next();
  if (next.done) return;
  await each(next.value);
  return drain(items, each);
};

export const readJson = async (read: () => Promise<unknown>) => {
  try {
    return await read();
  } catch {
    return undefined;
  }
};

export const createNoteRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const parsed = NoteRequestSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  const { transcript, noteStyle, specialty, clinicianNotes = '', template, preferences = [], background = '' } = parsed.data;
  if (!isNoteStyle(noteStyle) || !isSpecialty(specialty)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);

  const userId = c.get('scribeUserId');
  const at = deps.now();
  const month = monthOf(at);
  const limit = await noteLimit(deps, userId, c.get('scribeEmail'));
  if (limit !== null && (await deps.noteCounts.count(userId, month)) >= limit) {
    return c.json({ error: 'quota_exceeded', resetAt: nextMonth(at) }, HTTP_TOO_MANY);
  }

  return streamSSE(c, async (stream) => {
    const upstream = new AbortController();
    stream.onAbort(() => upstream.abort());
    let wrote = false;
    try {
      const chunks = deps.router.stream({
        model: 'smart',
        messages: [
          { role: 'system', content: noteSystemPrompt(noteStyle, specialty, template, preferences.filter(Boolean)) },
          { role: 'user', content: noteUserPrompt(transcript, clinicianNotes, background) },
        ],
        maxTokens: NOTE_MAX_TOKENS,
        signal: upstream.signal,
      });
      await drain(chunks[Symbol.asyncIterator](), async (chunk) => {
        if (chunk.type !== 'text' || !chunk.text) return;
        wrote = true;
        await send(stream, { type: 'text', text: chunk.text });
      });
      if (!wrote) throw new ProviderFailedError(false);
      // Only a finished note counts toward the month.
      const used = await deps.noteCounts.add(userId, month);
      await send(stream, { type: 'done', used, limit });
    } catch {
      if (upstream.signal.aborted) return;
      deps.logger.error({ msg: 'scribe note', code: 'provider_failed' });
      await send(stream, { type: 'error', code: 'provider_failed' });
    }
  });
};
