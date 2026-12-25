import { describe, it, expect } from 'vitest';
import { ChatRequestSchema, MODELS, MODEL_IDS, MAX_IMAGES_PER_REQUEST, PICTURE_BLOCKED, PLAN_LIMITS, SAFETY_POLICY, strongestAction, hotlinesFor, createSseParser, type SseEvent } from './index.js';

describe('ChatRequestSchema', () => {
  it('defaults model to fast', () => {
    expect(ChatRequestSchema.parse({ messages: [{ role: 'user', content: 'hi' }] }).model).toBe('fast');
  });
  it('rejects when last message is assistant', () => {
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'assistant', content: 'x' }] }).success).toBe(false);
  });
  it('rejects 201 messages and over-long content', () => {
    const many = Array.from({ length: 201 }, () => ({ role: 'user' as const, content: 'a' }));
    expect(ChatRequestSchema.safeParse({ messages: many }).success).toBe(false);
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', content: 'a'.repeat(120_001) }] }).success).toBe(false);
  });
});

const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('models and images', () => {
  it('lists every model once, free ones first', () => {
    expect(MODELS.map((m) => m.id)).toEqual([...MODEL_IDS]);
    expect(new Set(MODEL_IDS).size).toBe(MODEL_IDS.length);
    expect(MODELS.filter((m) => !m.pro).map((m) => m.id)).toEqual(['open', 'fast', 'glm-flash', 'gpt-oss']);
  });
  it('accepts any listed model and refuses others', () => {
    const one = { messages: [{ role: 'user', content: 'hi' }] };
    for (const id of MODEL_IDS) expect(ChatRequestSchema.safeParse({ ...one, model: id }).success).toBe(true);
    expect(ChatRequestSchema.safeParse({ ...one, model: 'gpt-9' }).success).toBe(false);
  });
  it('accepts a message that is only an image', () => {
    const r = ChatRequestSchema.safeParse({ messages: [{ role: 'user', content: '', images: [IMG] }] });
    expect(r.success).toBe(true);
  });
  it('refuses an empty message, a non-image data URL, and too many images', () => {
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', content: '' }] }).success).toBe(false);
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', content: 'x', images: ['data:text/html;base64,PGI+'] }] }).success).toBe(false);
    const many = Array.from({ length: MAX_IMAGES_PER_REQUEST + 1 }, () => IMG);
    const split = [{ role: 'user', content: 'a', images: many.slice(0, 4) }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c', images: many.slice(4) }];
    expect(ChatRequestSchema.safeParse({ messages: split }).success).toBe(false);
  });
  it('lets an assistant message carry no images', () => {
    expect(ChatRequestSchema.safeParse({ messages: [{ role: 'assistant', content: 'x', images: [IMG] }, { role: 'user', content: 'y' }] }).success).toBe(false);
  });
});

describe('limits and policy', () => {
  it('matches spec values', () => {
    expect(PLAN_LIMITS.free).toEqual({ messagesPerDay: 25, maxContextTokens: 8000, maxOutputTokens: 1500, models: ['open', 'fast', 'glm-flash', 'gpt-oss'] });
    expect(PLAN_LIMITS.pro).toEqual({ messagesPerDay: 500, maxContextTokens: 32000, maxOutputTokens: 4000, models: [...MODEL_IDS] });
    expect(SAFETY_POLICY.S4).toBe('block');
    expect(SAFETY_POLICY.S11).toBe('crisis');
    expect(SAFETY_POLICY.S1).toBe('allow');
  });
  it('adult sexual text is open in chat; minors and sex crimes stay blocked; pictures stay clean', () => {
    expect(SAFETY_POLICY.S12).toBe('allow');
    expect(SAFETY_POLICY.S3).toBe('block');
    expect(SAFETY_POLICY.S4).toBe('block');
    expect(PICTURE_BLOCKED).toContain('S12');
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
