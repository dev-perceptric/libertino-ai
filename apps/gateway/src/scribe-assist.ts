import type { Handler } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { z } from 'zod';
import {
  EM_CODES,
  MAX_CODES_NOTE_CHARS,
  MAX_EDIT_REQUEST_CHARS,
  MAX_LEARNED_PREFERENCES,
  MAX_PREFERENCE_CHARS,
  MAX_PRIOR_NOTES,
  MAX_SECTION_TITLE,
  MAX_TEMPLATE_SECTIONS,
  emDescription,
  isEmCode,
  isSpecialty,
  type DocumentEvent,
  type EmLevel,
  type EmResponse,
  type LearnResponse,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import { ProviderFailedError, type RouterRequest } from './router.js';
import {
  editSystemPrompt,
  editUserPrompt,
  emSystemPrompt,
  emUserPrompt,
  learnSystemPrompt,
  learnUserPrompt,
  previsitSystemPrompt,
  previsitUserPrompt,
} from './scribe-prompts.js';
import { drain, readJson, type ScribeEnv } from './scribe-visits.js';

// The helpers around a finished note: edit it with AI, learn the clinician's style from their edits, sum up a
// returning patient's earlier visits, and suggest the visit level. Like notes, nothing here is stored or logged.

const HTTP_INVALID = 422;
const HTTP_TOO_MANY = 429;
const HTTP_BAD_GATEWAY = 502;
const EDIT_MAX_TOKENS = 4_000;
const LEARN_MAX_TOKENS = 400;
const PREVISIT_MAX_TOKENS = 800;
const EM_MAX_TOKENS = 200;
const MAX_WHY_CHARS = 200;
const MAX_REASON_CHARS = 300;
const MAX_DATE_CHARS = 40;

const specialty = z.string().refine(isSpecialty);
const note = z.string().trim().min(1).max(MAX_CODES_NOTE_CHARS);

const EditSchema = z.object({
  note,
  sections: z.array(z.string().trim().min(1).max(MAX_SECTION_TITLE)).min(1).max(MAX_TEMPLATE_SECTIONS),
  request: z.string().trim().min(1).max(MAX_EDIT_REQUEST_CHARS),
  specialty,
});
const LearnSchema = z.object({ before: note, after: note, specialty });
const PrevisitSchema = z.object({
  notes: z.array(z.object({ date: z.string().max(MAX_DATE_CHARS), note })).min(1).max(MAX_PRIOR_NOTES),
  specialty,
  reason: z.string().max(MAX_REASON_CHARS).optional(),
});
const EmSchema = z.object({ note, specialty, patient: z.enum(['new', 'established']) });

// A heading of its own would split the note in the wrong place, so titles lose line breaks and "#".
const cleanTitle = (title: string) => title.replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('#', '').trim();

const send = async (stream: SSEStreamingApi, event: DocumentEvent) => {
  if (stream.aborted || stream.closed) return;
  try {
    await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
  } catch {
    // The browser left; nothing more to deliver.
  }
};

type Prompt = Pick<RouterRequest, 'messages' | 'maxTokens'>;

// Streams the model's words to the browser as text events, then done, or error if nothing came back.
const streamText = (deps: AppDeps, prompt: Prompt, logName: string): Handler<ScribeEnv> => (c) =>
  streamSSE(c, async (stream) => {
    const upstream = new AbortController();
    stream.onAbort(() => upstream.abort());
    let wrote = false;
    try {
      const chunks = deps.router.stream({ model: 'smart', ...prompt, signal: upstream.signal });
      await drain(chunks[Symbol.asyncIterator](), async (chunk) => {
        if (chunk.type !== 'text' || !chunk.text) return;
        wrote = true;
        await send(stream, { type: 'text', text: chunk.text });
      });
      if (!wrote) throw new ProviderFailedError(false);
      await send(stream, { type: 'done' });
    } catch {
      if (upstream.signal.aborted) return;
      deps.logger.error({ msg: logName, code: 'provider_failed' });
      await send(stream, { type: 'error', code: 'provider_failed' });
    }
  });

// The whole answer as one string, or null when the model failed.
const askFor = async (deps: AppDeps, prompt: Prompt, signal: AbortSignal): Promise<string | null> => {
  const upstream = new AbortController();
  signal.addEventListener('abort', () => upstream.abort());
  let answer = '';
  try {
    const chunks = deps.router.stream({ model: 'smart', ...prompt, signal: upstream.signal });
    await drain(chunks[Symbol.asyncIterator](), async (chunk) => {
      if (chunk.type === 'text') answer += chunk.text;
    });
    return answer;
  } catch {
    return null;
  }
};

// The JSON between the first `open` and the last `close` in the model's answer, even with a stray sentence or
// code fence around it.
const jsonIn = (answer: string, open: string, close: string): unknown => {
  const start = answer.indexOf(open);
  const end = answer.lastIndexOf(close);
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
};

// Short one-line preferences, at most a few, with nothing that looks like a heading.
export const checkedPreferences = (answer: string): string[] => {
  const found = jsonIn(answer, '[', ']');
  if (!Array.isArray(found)) return [];
  return found
    .filter((item): item is string => typeof item === 'string')
    .map((item) => cleanTitle(item).slice(0, MAX_PREFERENCE_CHARS))
    .filter(Boolean)
    .slice(0, MAX_LEARNED_PREFERENCES);
};

// A visit level for the right kind of patient, or null.
export const checkedEm = (answer: string, patient: 'new' | 'established'): EmLevel | null => {
  const found = jsonIn(answer, '{', '}');
  if (!found || typeof found !== 'object') return null;
  const { code, why } = found as { code?: unknown; why?: unknown };
  const wanted = String(code ?? '').trim();
  if (!isEmCode(wanted) || EM_CODES.find((item) => item.code === wanted)?.patient !== patient) return null;
  const reason = typeof why === 'string' ? why.trim().slice(0, MAX_WHY_CHARS) : '';
  return { code: wanted, description: emDescription(wanted), ...(reason ? { why: reason } : {}) };
};

export const createEditRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c, next) => {
  const parsed = EditSchema.safeParse(await readJson(() => c.req.json()));
  const sections = parsed.success ? parsed.data.sections.map(cleanTitle).filter(Boolean) : [];
  if (!parsed.success || !isSpecialty(parsed.data.specialty) || !sections.length) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);
  const prompt: Prompt = {
    messages: [
      { role: 'system', content: editSystemPrompt(parsed.data.specialty, sections) },
      { role: 'user', content: editUserPrompt(parsed.data.note, parsed.data.request) },
    ],
    maxTokens: EDIT_MAX_TOKENS,
  };
  return streamText(deps, prompt, 'scribe edit')(c, next);
};

export const createPrevisitRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c, next) => {
  const parsed = PrevisitSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success || !isSpecialty(parsed.data.specialty)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);
  const prompt: Prompt = {
    messages: [
      { role: 'system', content: previsitSystemPrompt(parsed.data.specialty) },
      { role: 'user', content: previsitUserPrompt(parsed.data.notes, parsed.data.reason ?? '') },
    ],
    maxTokens: PREVISIT_MAX_TOKENS,
  };
  return streamText(deps, prompt, 'scribe previsit')(c, next);
};

export const createLearnRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const parsed = LearnSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success || !isSpecialty(parsed.data.specialty)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);
  const answer = await askFor(
    deps,
    {
      messages: [
        { role: 'system', content: learnSystemPrompt(parsed.data.specialty, MAX_LEARNED_PREFERENCES) },
        { role: 'user', content: learnUserPrompt(parsed.data.before, parsed.data.after) },
      ],
      maxTokens: LEARN_MAX_TOKENS,
    },
    c.req.raw.signal,
  );
  if (answer === null) {
    deps.logger.error({ msg: 'scribe learn', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
  const body: LearnResponse = { preferences: checkedPreferences(answer) };
  return c.json(body);
};

export const createEmRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const parsed = EmSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success || !isSpecialty(parsed.data.specialty)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);
  const { patient } = parsed.data;
  const codes = EM_CODES.filter((item) => item.patient === patient).map((item) => item.code);
  const answer = await askFor(
    deps,
    {
      messages: [
        { role: 'system', content: emSystemPrompt(parsed.data.specialty, patient, codes) },
        { role: 'user', content: emUserPrompt(parsed.data.note) },
      ],
      maxTokens: EM_MAX_TOKENS,
    },
    c.req.raw.signal,
  );
  if (answer === null) {
    deps.logger.error({ msg: 'scribe em', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
  const body: EmResponse = { em: checkedEm(answer, patient) };
  return c.json(body);
};
