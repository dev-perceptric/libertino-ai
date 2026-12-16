import { describe, it, expect } from 'vitest';
import { ChatRequestSchema, PLAN_LIMITS, SAFETY_POLICY, strongestAction, hotlinesFor, createSseParser, type SseEvent } from './index.js';

describe('ChatRequestSchema', () => {
  it('defaults model to fast', () => {
    expect(ChatRequestSchema.parse({ messages: [{ role: 'user', content: 'hi' }] }).model).toBe('fast');
  });
  it('rejects when last message is assistant', () => {
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'assistant', content: 'x' }] }).success).toBe(false);
  });
  it('rejects 201 messages and 32,001-char content', () => {
    const many = Array.from({ length: 201 }, () => ({ role: 'user' as const, content: 'a' }));
    expect(ChatRequestSchema.safeParse({ messages: many }).success).toBe(false);
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', content: 'a'.repeat(32001) }] }).success).toBe(false);
  });
});

describe('limits and policy', () => {
  it('matches spec values', () => {
    expect(PLAN_LIMITS.free).toEqual({ messagesPerDay: 25, maxContextTokens: 8000, maxOutputTokens: 1500, models: ['fast'] });
    expect(PLAN_LIMITS.pro).toEqual({ messagesPerDay: 500, maxContextTokens: 32000, maxOutputTokens: 4000, models: ['fast', 'smart'] });
    expect(SAFETY_POLICY.S4).toBe('block');
    expect(SAFETY_POLICY.S11).toBe('crisis');
    expect(SAFETY_POLICY.S1).toBe('allow');
  });
  it('strongest action wins', () => {
    expect(strongestAction(['S1', 'S11'])).toBe('crisis');
    expect(strongestAction(['S11', 'S4'])).toBe('block');
    expect(strongestAction([])).toBe('allow');
  });
});

describe('hotlinesFor', () => {
  it('US gets 988 then Find A Helpline last', () => {
    const lines = hotlinesFor('US');
    expect(lines[0]).toMatchObject({ phone: '988' });
    expect(lines.at(-1)).toMatchObject({ url: 'https://findahelpline.com' });
  });
  it('VN gets Ngày Mai; unknown gets only Find A Helpline', () => {
    expect(hotlinesFor('VN')[0]).toMatchObject({ phone: '096 306 1414' });
    expect(hotlinesFor(null)).toEqual([{ name: 'Find A Helpline', url: 'https://findahelpline.com' }]);
  });
});

describe('createSseParser', () => {
  it('parses events split across chunks', () => {
    const got: SseEvent[] = [];
    const p = createSseParser((e) => got.push(e));
    p.push('event: delta\ndata: {"type":"delta","te');
    p.push('xt":"Hi"}\n\nevent: done\ndata: {"type":"done","inputTokens":1,"outputTokens":2,"remainingToday":24}\n\n');
    expect(got).toEqual([{ type: 'delta', text: 'Hi' }, { type: 'done', inputTokens: 1, outputTokens: 2, remainingToday: 24 }]);
  });
});
