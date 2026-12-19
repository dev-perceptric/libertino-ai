import type { Handler } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { z } from 'zod';
import {
  MAX_CODES_NOTE_CHARS,
  MAX_DOCUMENT_INSTRUCTIONS,
  MAX_FIELD_NAME_CHARS,
  MAX_FIELD_OPTIONS,
  MAX_FIELD_VALUE_CHARS,
  MAX_FORM_FIELDS,
  MAX_RECIPIENT_CHARS,
  isDocumentKind,
  isHandoutLanguage,
  isSpecialty,
  type DocumentEvent,
  type FormField,
  type FormFillResponse,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import { ProviderFailedError } from './router.js';
import { documentSystemPrompt, documentUserPrompt, formSystemPrompt, formUserPrompt } from './scribe-prompts.js';
import { drain, readJson, type ScribeEnv } from './scribe-visits.js';

// Letters (work and school notes, referrals, patient instructions...) and fillable PDF forms, written from a
// finished visit note. Like notes, nothing here is stored or logged. A PDF never reaches the server: the browser
// sends its field names and fills in the answers itself.

const HTTP_INVALID = 422;
const HTTP_TOO_MANY = 429;
const HTTP_BAD_GATEWAY = 502;
const DOCUMENT_MAX_TOKENS = 2_500;
const FORM_MAX_TOKENS = 3_000;

const DocumentSchema = z.object({
  kind: z.string().refine(isDocumentKind),
  note: z.string().trim().min(1).max(MAX_CODES_NOTE_CHARS),
  specialty: z.string().refine(isSpecialty),
  recipient: z.string().max(MAX_RECIPIENT_CHARS).optional(),
  instructions: z.string().max(MAX_DOCUMENT_INSTRUCTIONS).optional(),
  language: z.string().refine(isHandoutLanguage).optional(),
});

const FieldSchema = z.object({
  name: z.string().min(1).max(MAX_FIELD_NAME_CHARS),
  type: z.enum(['text', 'checkbox', 'choice']),
  options: z.array(z.string().max(MAX_FIELD_NAME_CHARS)).max(MAX_FIELD_OPTIONS).optional(),
});

const FormSchema = z.object({
  note: z.string().trim().min(1).max(MAX_CODES_NOTE_CHARS),
  specialty: z.string().refine(isSpecialty),
  fields: z.array(FieldSchema).min(1).max(MAX_FORM_FIELDS),
});

// "December 19, 2026", the date a letter carries.
const letterDate = (at: Date) => at.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

// One line with no line breaks, for text that goes inside the prompt's own lines.
const oneLine = (text: string) => text.replaceAll('\n', ' ').replaceAll('\r', ' ').trim();

const send = async (stream: SSEStreamingApi, event: DocumentEvent) => {
  if (stream.aborted || stream.closed) return;
  try {
    await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
  } catch {
    // The browser left; nothing more to deliver.
  }
};

export const createDocumentRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const parsed = DocumentSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  const { kind, note, specialty, recipient = '', instructions = '', language = 'English' } = parsed.data;
  if (!isDocumentKind(kind) || !isSpecialty(specialty) || !isHandoutLanguage(language)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (kind === 'custom' && !instructions.trim()) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);

  const system = documentSystemPrompt({
    kind,
    specialty,
    clinicianName: oneLine(c.get('scribeName')) || 'the clinician',
    today: letterDate(deps.now()),
    recipient: oneLine(recipient),
    language,
  });

  return streamSSE(c, async (stream) => {
    const upstream = new AbortController();
    stream.onAbort(() => upstream.abort());
    let wrote = false;
    try {
      const chunks = deps.router.stream({
        model: 'smart',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: documentUserPrompt(note, instructions) },
        ],
        maxTokens: DOCUMENT_MAX_TOKENS,
        signal: upstream.signal,
      });
      await drain(chunks[Symbol.asyncIterator](), async (chunk) => {
        if (chunk.type !== 'text' || !chunk.text) return;
        wrote = true;
        await send(stream, { type: 'text', text: chunk.text });
      });
      if (!wrote) throw new ProviderFailedError(false);
      await send(stream, { type: 'done' });
    } catch {
      if (upstream.signal.aborted) return;
      deps.logger.error({ msg: 'scribe document', code: 'provider_failed' });
      await send(stream, { type: 'error', code: 'provider_failed' });
    }
  });
};

// The JSON object in the model's answer, even with a stray sentence or code fence around it.
const objectIn = (answer: string): Record<string, unknown> => {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) return {};
  try {
    const parsed: unknown = JSON.parse(answer.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// A value that fits its field, or null: text is trimmed and capped, a checkbox takes true or false, a choice
// must be one of its options.
const fitValue = (field: FormField, value: unknown): string | boolean | null => {
  if (field.type === 'checkbox') return typeof value === 'boolean' ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  if (field.type === 'choice') return field.options?.includes(value) ? value : null;
  return value.trim().slice(0, MAX_FIELD_VALUE_CHARS);
};

// Keeps answers for fields the form really has, in the shape each field takes.
export const checkedValues = (fields: readonly FormField[], answer: string): FormFillResponse['values'] => {
  const proposed = objectIn(answer);
  return fields.reduce<FormFillResponse['values']>((values, field) => {
    const value = Object.hasOwn(proposed, field.name) ? fitValue(field, proposed[field.name]) : null;
    return value === null ? values : { ...values, [field.name]: value };
  }, {});
};

export const createFormFillRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const parsed = FormSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success || !isSpecialty(parsed.data.specialty)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);
  const { note, specialty, fields } = parsed.data;

  const upstream = new AbortController();
  c.req.raw.signal.addEventListener('abort', () => upstream.abort());
  let answer = '';
  try {
    const chunks = deps.router.stream({
      model: 'smart',
      messages: [
        { role: 'system', content: formSystemPrompt(specialty) },
        { role: 'user', content: formUserPrompt(note, fields) },
      ],
      maxTokens: FORM_MAX_TOKENS,
      signal: upstream.signal,
    });
    await drain(chunks[Symbol.asyncIterator](), async (chunk) => {
      if (chunk.type === 'text') answer += chunk.text;
    });
  } catch {
    deps.logger.error({ msg: 'scribe form', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
  const body: FormFillResponse = { values: checkedValues(fields, answer) };
  return c.json(body);
};
