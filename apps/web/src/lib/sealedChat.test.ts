import { SEALED_CHECK_MODEL, type SseEvent } from '@libertino/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SealFailedError, type SealedCall } from './seal';
import { guardBody } from './sealedGuard';
import { sealedModel, streamSealedChat } from './sealedChat';

const verdict = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }));
const reply = (texts: string[], opts: { cut?: boolean; remaining?: string } = {}) => {
  const lines = texts.map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
  if (!opts.cut) lines.push('data: [DONE]\n\n');
  return new Response(lines.join(''), { headers: { 'X-Libertino-Remaining': opts.remaining ?? '24' } });
};

type Script = { checks?: (string | Error)[]; answer?: () => Response | Promise<Response> };

const run = async (script: Script = {}, over: Partial<Parameters<typeof streamSealedChat>[0]> = {}, signal = new AbortController().signal) => {
  const calls: SealedCall[] = [];
  const checks = [...(script.checks ?? [])];
  const call = async (request: SealedCall) => {
    calls.push(request);
    if (!request.check) return (script.answer ?? (() => reply(['Hello ', 'there'])))();
    const next = checks.shift() ?? 'safe';
    if (next instanceof Error) throw next;
    return verdict(next);
  };
  const events: SseEvent[] = [];
  await streamSealedChat({ messages: [{ role: 'user', content: 'hi' }], model: 'gemma', plan: 'free', country: 'US', ...over }, 'tok', (e) => events.push(e), signal, async () => {}, call);
  return { events, calls, types: events.map((e) => e.type) };
};

beforeEach(() => vi.stubGlobal('location', { assign: vi.fn() }));

describe('a sealed message', () => {
  it('is checked, answered and checked again', async () => {
    const { events, calls } = await run();
    expect(calls.map((c) => [c.model, Boolean(c.check)])).toEqual([[SEALED_CHECK_MODEL, true], ['gemma4-31b', false], [SEALED_CHECK_MODEL, true]]);
    expect(events).toEqual([
      { type: 'delta', text: 'Hello ' },
      { type: 'delta', text: 'there' },
      { type: 'done', inputTokens: 0, outputTokens: 0, remainingToday: 24 },
    ]);
  });

  it('never leaves the browser when the check blocks it', async () => {
    const { types, calls } = await run({ checks: ['unsafe\nS4'] });
    expect(types).toEqual(['abort', 'done']);
    expect(calls.every((c) => c.check)).toBe(true);
  });

  it('shows local hotlines first when someone may be in danger', async () => {
    const { events, calls } = await run({ checks: ['unsafe\nS11'] });
    expect(events[0]).toMatchObject({ type: 'crisis', country: 'US', lines: [{ phone: '988' }, {}] });
    expect(String(calls[1].body)).toContain('Never give methods');
  });

  it('takes the reply down when the check on it fails', async () => {
    const { types, events } = await run({ checks: ['safe', 'unsafe\nS9'] });
    expect(types).toEqual(['delta', 'delta', 'abort', 'done']);
    expect(events[2]).toEqual({ type: 'abort', reason: 'policy' });
  });

  it('checks a long reply while it is still arriving', async () => {
    const { calls } = await run({ answer: () => reply(['a'.repeat(2100), 'b'.repeat(2100), 'c']) });
    expect(calls.filter((c) => c.check).length).toBeGreaterThanOrEqual(3);
  });

  it('sends nothing when the safety check is down or unreadable', async () => {
    for (const bad of [new Error('x'), 'I think this is safe']) {
      const { events, calls } = await run({ checks: [bad, bad] });
      expect(events).toEqual([{ type: 'error', code: 'safety_unavailable' }]);
      expect(calls.every((c) => c.check)).toBe(true);
    }
  });

  it('sends nothing when the hardware cannot be verified', async () => {
    const { events, calls } = await run({ checks: [new SealFailedError()] });
    expect(events).toEqual([{ type: 'error', code: 'seal_failed' }]);
    expect(calls).toHaveLength(1);
  });

  it('passes on the daily limit and says when a reply is cut or empty', async () => {
    const limit = await run({ answer: () => new Response(JSON.stringify({ error: 'quota_exceeded', resetAt: 'T' }), { status: 429 }) });
    expect(limit.events).toEqual([{ type: 'error', code: 'quota_exceeded', resetAt: 'T' }]);
    expect((await run({ answer: () => reply(['half'], { cut: true }) })).types).toEqual(['delta', 'error', 'done']);
    expect((await run({ answer: () => reply([]) })).events[0]).toEqual({ type: 'error', code: 'empty_reply' });
  });

  it('stops quietly when the person presses Stop', async () => {
    const stop = new AbortController();
    const { types } = await run({ answer: () => { stop.abort(); return reply(['late']); } }, {}, stop.signal);
    expect(types).toEqual([]);
  });

  it('uses a model that can see when there are pictures, for the check too', async () => {
    const images = ['data:image/png;base64,AAAA'];
    const { calls } = await run({}, { model: 'oss', messages: [{ role: 'user', content: 'what is this', images }] });
    expect(calls.map((c) => c.model)).toEqual(['gemma4-31b', 'gemma4-31b', 'gemma4-31b']);
    expect(sealedModel('kimi', true).id).toBe('kimi');
    expect(sealedModel('oss', false).id).toBe('oss');
  });
});

it('the check reads the last message in full and treats the chat as data', () => {
  const long = 'x'.repeat(9000);
  const { body } = guardBody([{ role: 'user', content: long }, { role: 'assistant', content: 'ok' }, { role: 'user', content: long }]);
  const { messages } = JSON.parse(body) as { messages: { role: string; content: string }[] };
  expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
  const seen = JSON.parse(messages[1].content) as { text: string }[];
  expect(seen.map((m) => m.text.length)).toEqual([4000, 2, 9000]);
});
