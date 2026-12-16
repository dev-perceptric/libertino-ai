import { describe, expect, it } from 'vitest';
import type { ChatMessage, HotlineLine, SseEvent } from '@libertino/contracts';
import { applyEvent, deleteExchange, editPoint, MAX_SENT_MESSAGES, requestMessages, retryPoint, settle, startTurn, type Turn, type UiMessage } from './chatSession';

const LONG_HISTORY = 300;
const LEFT = 3;
const isEven = (i: number) => i % 2 === 0;
const run = (events: SseEvent[]): Turn => events.reduce(applyEvent, startTurn());
const crisisLines: HotlineLine[] = [{ name: '988 Lifeline', phone: '988' }];
const ended = { dropped: false, stopped: false };
const dropped = { dropped: true, stopped: false };

describe('requestMessages', () => {
  it('sends at most 200 messages, ending with the new one', () => {
    const history: ChatMessage[] = Array.from({ length: LONG_HISTORY }, (_, i) => ({
      role: isEven(i) ? 'user' : 'assistant',
      content: `m${i}`,
    }));
    const sent = requestMessages(history, 'new');
    expect(sent.length).toBeLessThanOrEqual(MAX_SENT_MESSAGES);
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'new' });
    expect(sent[0]?.role).toBe('user');
  });

  it('keeps a short history whole', () => {
    expect(requestMessages([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], 'c')).toHaveLength(LEFT);
  });
});

describe('settle', () => {
  it('a finished reply is shown and saved', () => {
    const out = settle(run([{ type: 'delta', text: 'hi' }, { type: 'done', inputTokens: 1, outputTokens: 1, remainingToday: LEFT }]), ended);
    expect(out).toMatchObject({ show: true, save: true, restoreDraft: false, notice: null });
    expect(out.reply).toMatchObject({ content: 'hi', status: 'done' });
  });

  it('safety check down mid-reply: the partial reply is removed, the draft comes back', () => {
    const turn = run([{ type: 'delta', text: 'partial' }, { type: 'error', code: 'safety_unavailable' }, { type: 'done', inputTokens: 1, outputTokens: 1, remainingToday: LEFT }]);
    const out = settle(turn, ended);
    expect(out).toMatchObject({ show: false, save: false, restoreDraft: true });
    expect(out.notice).toBe('The safety check went down mid-reply, so this reply was removed. Try again in a minute.');
  });

  it('safety check down before any text: draft comes back with the not-counted copy', () => {
    const out = settle(run([{ type: 'error', code: 'safety_unavailable' }]), ended);
    expect(out).toMatchObject({ show: false, save: false, restoreDraft: true });
    expect(out.notice).toContain("wasn't counted");
  });

  it('a failure after a crisis event keeps the hotlines on screen and saves nothing', () => {
    const out = settle(run([{ type: 'crisis', country: null, lines: crisisLines }, { type: 'error', code: 'provider_failed' }]), ended);
    expect(out).toMatchObject({ show: true, save: false, restoreDraft: false });
    expect(out.reply.crisis).toEqual(crisisLines);
    expect(out.reply.content).toBe('');
  });

  it('provider failure after text keeps the partial as cut off and saves it', () => {
    const out = settle(run([{ type: 'delta', text: 'half' }, { type: 'error', code: 'provider_failed' }, { type: 'done', inputTokens: 1, outputTokens: 1, remainingToday: LEFT }]), ended);
    expect(out).toMatchObject({ show: true, save: true, notice: null });
    expect(out.reply.status).toBe('cut_off');
  });

  it('a dropped connection after text keeps the partial, saves it, and says why', () => {
    const out = settle(run([{ type: 'crisis', country: null, lines: crisisLines }, { type: 'delta', text: 'half' }]), dropped);
    expect(out).toMatchObject({ show: true, save: true, restoreDraft: false });
    expect(out.reply).toMatchObject({ content: 'half', status: 'cut_off', crisis: crisisLines });
    expect(out.notice).toBe('The connection dropped, so the reply was cut off.');
  });

  it('a dropped connection before any text puts the draft back', () => {
    const out = settle(run([]), dropped);
    expect(out).toMatchObject({ show: false, save: false, restoreDraft: true, notice: 'The connection dropped. Try again.' });
  });

  it('a policy abort is shown and saved even if done never came', () => {
    const out = settle(run([{ type: 'delta', text: 'x' }, { type: 'abort', reason: 'policy' }]), dropped);
    expect(out).toMatchObject({ show: true, save: true, notice: null });
    expect(out.reply).toMatchObject({ content: '', status: 'removed', abortReason: 'policy' });
  });

  it('quota errors give the limit and put the draft back', () => {
    const out = settle(run([{ type: 'error', code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00Z' }]), ended);
    expect(out).toMatchObject({ show: false, restoreDraft: true, notice: null });
    expect(out.limited).toEqual({ code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00Z' });
  });

  it('stopping after text keeps the partial without a notice', () => {
    const out = settle(run([{ type: 'delta', text: 'some' }]), { dropped: true, stopped: true });
    expect(out).toMatchObject({ show: true, save: true, notice: null });
    expect(out.reply.status).toBe('cut_off');
  });

  it('stopping before text puts the draft back without a notice', () => {
    const out = settle(run([]), { dropped: true, stopped: true });
    expect(out).toMatchObject({ show: false, restoreDraft: true, notice: null });
  });
});

describe('message actions', () => {
  const msg = (role: 'user' | 'assistant', content: string): UiMessage => ({ id: content, role, content, status: 'done' });
  const thread = [msg('user', 'q1'), msg('assistant', 'a1'), msg('user', 'q2'), msg('assistant', 'a2')];

  it('regenerating a reply resends its prompt with the history before it', () => {
    expect(retryPoint(thread, 3)).toEqual({ before: thread.slice(0, 2), text: 'q2' });
    expect(retryPoint(thread, 0)).toBeNull();
  });

  it('editing a message keeps only what came before it', () => {
    expect(editPoint(thread, 2)).toEqual(thread.slice(0, 2));
  });

  it('deleting a reply removes it and its prompt', () => {
    expect(deleteExchange(thread, 1).map((m) => m.content)).toEqual(['q2', 'a2']);
  });
});
