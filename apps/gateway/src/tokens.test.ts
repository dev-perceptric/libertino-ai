import { it, expect } from 'vitest';
import type { ChatMessage } from '@libertino/contracts';
import { estimateTokens, fitContext } from './tokens.js';

const m = (role: ChatMessage['role'], content: string): ChatMessage => ({ role, content });

it('estimateTokens is ceil(chars / 4)', () => {
  expect(estimateTokens('')).toBe(0);
  expect(estimateTokens('abcd')).toBe(1);
  expect(estimateTokens('abcde')).toBe(2);
});
it('fitContext drops oldest and always keeps last user message', () => {
  const msgs = [m('user', 'a'.repeat(400)), m('assistant', 'b'.repeat(400)), m('user', 'c'.repeat(40))];
  expect(fitContext(msgs, 120).map((x) => x.content[0])).toEqual(['b', 'c']);
});
it('fitContext trims a single oversized last message from the start', () => {
  const out = fitContext([m('user', 'x'.repeat(1000) + 'END')], 100);
  expect(out).toHaveLength(1);
  expect(out[0].content.endsWith('END')).toBe(true);
  expect(estimateTokens(out[0].content)).toBeLessThanOrEqual(100);
});
it('fitContext keeps everything when it fits', () => {
  const msgs = [m('user', 'a'), m('assistant', 'b'), m('user', 'c')];
  expect(fitContext(msgs, 8000)).toEqual(msgs);
});
