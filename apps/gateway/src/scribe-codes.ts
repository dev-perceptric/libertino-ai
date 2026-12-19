import type { Handler } from 'hono';
import { z } from 'zod';
import {
  MAX_CODE_SEARCH_RESULTS,
  MAX_CODES_NOTE_CHARS,
  MAX_SUGGESTED_CODES,
  isSpecialty,
  type CodesResponse,
  type IcdCode,
} from '@libertino/contracts';
import type { AppDeps } from './app.js';
import type { Icd10 } from './icd10.js';
import { codesSystemPrompt, codesUserPrompt } from './scribe-prompts.js';
import { drain, readJson, type ScribeEnv } from './scribe-visits.js';

// ICD-10-CM suggestions for a finished note, and code lookup. The model only proposes codes: each one is checked
// against the CMS list and given its official description, so a made-up or non-billable code never comes back.
// Like the note route, nothing from the note is stored or logged.

const HTTP_INVALID = 422;
const HTTP_TOO_MANY = 429;
const HTTP_BAD_GATEWAY = 502;
// A few short JSON objects.
const CODES_MAX_TOKENS = 800;
const MAX_WHY_CHARS = 160;
const MAX_QUERY_CHARS = 80;

const CodesRequestSchema = z.object({
  note: z.string().trim().min(1).max(MAX_CODES_NOTE_CHARS),
  specialty: z.string().refine(isSpecialty),
});

const SuggestionSchema = z.array(z.object({ code: z.string(), why: z.string().optional() }).passthrough());

// The JSON array in the model's answer, even with a stray sentence or code fence around it.
const suggestionsIn = (answer: string) => {
  const start = answer.indexOf('[');
  const end = answer.lastIndexOf(']');
  if (start < 0 || end < start) return [];
  try {
    const parsed = SuggestionSchema.safeParse(JSON.parse(answer.slice(start, end + 1)));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
};

// Keeps codes on the CMS list, once each, in the model's order, with the official description.
export const checkedCodes = (icd10: Icd10, answer: string): IcdCode[] =>
  suggestionsIn(answer)
    .reduce<IcdCode[]>((kept, suggestion) => {
      const entry = icd10.lookup(suggestion.code);
      if (!entry || kept.some((code) => code.code === entry.code)) return kept;
      const why = suggestion.why?.trim().slice(0, MAX_WHY_CHARS);
      return [...kept, { ...entry, ...(why ? { why } : {}) }];
    }, [])
    .slice(0, MAX_SUGGESTED_CODES);

export const createCodesRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const parsed = CodesRequestSchema.safeParse(await readJson(() => c.req.json()));
  if (!parsed.success || !isSpecialty(parsed.data.specialty)) return c.json({ error: 'invalid_request' }, HTTP_INVALID);
  if (!(await deps.segmentLimit.take(c.get('scribeUserId')))) return c.json({ error: 'rate_limited' }, HTTP_TOO_MANY);

  const upstream = new AbortController();
  c.req.raw.signal.addEventListener('abort', () => upstream.abort());
  let answer = '';
  try {
    const chunks = deps.router.stream({
      model: 'smart',
      messages: [
        { role: 'system', content: codesSystemPrompt(parsed.data.specialty, MAX_SUGGESTED_CODES) },
        { role: 'user', content: codesUserPrompt(parsed.data.note) },
      ],
      maxTokens: CODES_MAX_TOKENS,
      signal: upstream.signal,
    });
    await drain(chunks[Symbol.asyncIterator](), async (chunk) => {
      if (chunk.type === 'text') answer += chunk.text;
    });
  } catch {
    deps.logger.error({ msg: 'scribe codes', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP_BAD_GATEWAY);
  }
  const body: CodesResponse = { codes: checkedCodes(deps.icd10, answer) };
  return c.json(body);
};

export const createCodeSearchRoute = (deps: AppDeps): Handler<ScribeEnv> => async (c) => {
  const query = (c.req.query('q') ?? '').slice(0, MAX_QUERY_CHARS);
  const body: CodesResponse = { codes: deps.icd10.search(query, MAX_CODE_SEARCH_RESULTS) };
  return c.json(body);
};
