import { describe, expect, it } from 'vitest';
import type { ChatMessage, HotlineLine, SseEvent } from '@libertino/contracts';
import { MAX_IMAGES_PER_REQUEST } from '@libertino/contracts';
import { applyEvent, deleteExchange, editPoint, fromStored, MAX_SENT_MESSAGES, PICTURE_NOTE, requestMessages, retryPoint, settle, startTurn, toStored, type Turn, type UiMessage } from './chatSession';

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
    expect(retryPoint(thread, 3)).toEqual({ before: thread.slice(0, 2), text: 'q2', attach: { images: [], files: [] } });
    expect(retryPoint(thread, 0)).toBeNull();
  });

  it('editing a message keeps only what came before it', () => {
    expect(editPoint(thread, 2)).toEqual(thread.slice(0, 2));
  });

  it('deleting a reply removes it and its prompt', () => {
    expect(deleteExchange(thread, 1).map((m) => m.content)).toEqual(['q2', 'a2']);
  });
});

const IMG = 'data:image/jpeg;base64,AAAA';
const notes = { name: 'notes.txt', text: 'line one' };
const msg = (over: Partial<UiMessage>): UiMessage => ({ id: crypto.randomUUID(), role: 'user', content: '', status: 'done', ...over });

describe('pictures and files', () => {
  it('a message with only a picture or only a file is still saved, with what it carries', () => {
    const stored = toStored([msg({ images: [IMG] }), msg({ role: 'assistant', content: 'a cat' }), msg({ files: [notes] })]);
    expect(stored).toEqual([{ role: 'user', content: '', images: [IMG] }, { role: 'assistant', content: 'a cat' }, { role: 'user', content: '', files: [notes] }]);
    expect(fromStored(stored)[0]).toMatchObject({ role: 'user', content: '', images: [IMG] });
  });

  it('files are sent as text after the words; pictures ride along', () => {
    const out = requestMessages([], 'sum this up', { images: [IMG], files: [notes] });
    expect(out).toEqual([{ role: 'user', content: 'sum this up\n\nFile: notes.txt\n```\nline one\n```', images: [IMG] }]);
  });

  it('earlier files stay in the conversation', () => {
    const out = requestMessages([{ role: 'user', content: 'read', files: [notes] }, { role: 'assistant', content: 'ok' }], 'and?');
    expect(out[0].content).toContain('line one');
  });

  it('only the newest pictures are sent, and an old picture-only message says so', () => {
    const old = [{ role: 'user' as const, content: '', images: [IMG, IMG] }, { role: 'assistant' as const, content: 'nice' }];
    const out = requestMessages(old, 'and these', { images: Array.from({ length: MAX_IMAGES_PER_REQUEST }, () => IMG), files: [] });
    expect(out[0]).toEqual({ role: 'user', content: '[2 pictures not shown again]' });
    expect(out.at(-1)?.images).toHaveLength(MAX_IMAGES_PER_REQUEST);
  });

  it('regenerating resends the prompt with its pictures and files', () => {
    const thread = [msg({ content: 'q', images: [IMG], files: [notes] }), msg({ role: 'assistant', content: 'a' })];
    expect(retryPoint(thread, 1)).toEqual({ before: [], text: 'q', attach: { images: [IMG], files: [notes] } });
  });
});

describe('picture turns', () => {
  const made = { url: 'data:image/png;base64,iVBOR', prompt: 'a red fox', model: 'flux-schnell', size: 'square' } as const;
  const prompt: UiMessage = { id: 'u', role: 'user', content: 'a red fox', status: 'done' };
  const picture: UiMessage = { id: 'p', role: 'assistant', content: '', status: 'done', kind: 'picture', made };

  it('a made picture is saved even with no words, and comes back as a picture turn', () => {
    const stored = toStored([prompt, picture]);
    expect(stored).toEqual([{ role: 'user', content: 'a red fox' }, { role: 'assistant', content: '', made }]);
    expect(fromStored(stored)[1]).toMatchObject({ kind: 'picture', made, status: 'done' });
  });

  it('the AI reads a short note in place of the picture', () => {
    const sent = requestMessages(toStored([prompt, picture]), 'make it blue');
    expect(sent[1]).toEqual({ role: 'assistant', content: PICTURE_NOTE });
    expect(sent[1]).not.toHaveProperty('images');
  });

  it('regenerating a picture asks for the same picture again', () => {
    expect(retryPoint([prompt, picture], 1)).toEqual({
      before: [],
      text: 'a red fox',
      attach: { images: [], files: [] },
      picture: { model: 'flux-schnell', size: 'square' },
    });
  });
});
