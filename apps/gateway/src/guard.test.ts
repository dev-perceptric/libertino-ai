import { it, expect } from 'vitest';
import { createGuard, parseGuardOutput, GuardUnavailableError } from './guard.js';
import { testConfig as cfg, fakeFetch, status, guardReply } from '../test/fakes.js';

it.each([
  ['safe', { action: 'allow', categories: [] }],
  ['unsafe\nS1', { action: 'allow', categories: ['S1'] }],
  ['unsafe\nS11', { action: 'crisis', categories: ['S11'] }],
  ['unsafe\nS11,S4', { action: 'block', categories: ['S11', 'S4'] }],
  ['  unsafe\nS12  ', { action: 'allow', categories: ['S12'] }],
  ['unsafe\nS12,S4', { action: 'block', categories: ['S12', 'S4'] }],
  ['unsafe\nS3', { action: 'block', categories: ['S3'] }],
])('parses %j', (txt, v) => expect(parseGuardOutput(txt)).toEqual(v));

it.each(['', 'maybe', 'unsafe', 'unsafe\nS99', 'Safe!', 'safe\nS1'])('garbage %j throws GuardUnavailableError', (txt) =>
  expect(() => parseGuardOutput(txt)).toThrow(GuardUnavailableError));

it('retries once then throws on two 500s; sends no system messages', async () => {
  const { fetch, calls } = fakeFetch([status(500), status(500)]);
  await expect(createGuard(cfg, fetch).check([{ role: 'system', content: 'S' }, { role: 'user', content: 'u' }])).rejects.toBeInstanceOf(GuardUnavailableError);
  expect(calls).toHaveLength(2);
  expect(calls[0].body.messages).toEqual([{ role: 'user', content: 'u' }]);
  expect(calls[0].body.model).toBe('meta-llama/Llama-Guard-4-12B');
  expect(calls[0].body.temperature).toBe(0);
  expect(calls[0].body.max_tokens).toBe(20);
  expect(calls[0].url).toBe('https://api.deepinfra.com/v1/openai/chat/completions');
});

it('returns the verdict and sends at most 6 messages, starting with the user', async () => {
  const { fetch, calls } = fakeFetch([guardReply('unsafe\nS11')]);
  const convo = Array.from({ length: 9 }, (_, i) => ({ role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant', content: `m${i}` }));
  expect(await createGuard(cfg, fetch).check(convo)).toEqual({ action: 'crisis', categories: ['S11'] });
  expect(calls[0].body.messages.map((m: { content: string }) => m.content)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8']);
  expect(Object.keys(calls[0].headers).sort()).toEqual(['authorization', 'content-type']);
});

it('a garbage answer then a good answer succeeds on the retry', async () => {
  const { fetch, calls } = fakeFetch([guardReply('I cannot help'), guardReply('safe')]);
  expect(await createGuard(cfg, fetch).check([{ role: 'user', content: 'u' }])).toEqual({ action: 'allow', categories: [] });
  expect(calls).toHaveLength(2);
});

const roles = (msgs: { role: string }[]) => msgs.map((m) => m.role);

it('input check window alternates, starts and ends with the user, merging repeated roles', async () => {
  const { fetch, calls } = fakeFetch([guardReply('safe')]);
  const convo = [
    { role: 'user' as const, content: 'a' }, { role: 'assistant' as const, content: 'b' },
    { role: 'user' as const, content: 'c' }, { role: 'user' as const, content: 'd' },
    { role: 'assistant' as const, content: 'e' }, { role: 'user' as const, content: 'f' },
    { role: 'assistant' as const, content: 'g' }, { role: 'user' as const, content: 'h' },
  ];
  await createGuard(cfg, fetch).check(convo);
  const sent = calls[0].body.messages;
  expect(roles(sent)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
  expect(sent[0].content).toBe('c\n\nd');
});

it('output check window starts with the user and ends with the assistant', async () => {
  const { fetch, calls } = fakeFetch([guardReply('safe')]);
  const convo = Array.from({ length: 10 }, (_, i) => ({ role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant', content: `m${i}` }));
  await createGuard(cfg, fetch).check(convo);
  expect(roles(calls[0].body.messages)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
});

it('images reach the safety check as image parts, merged with the words around them', async () => {
  const { fetch, calls } = fakeFetch([guardReply('safe')]);
  const img = { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AAAA' } };
  await createGuard(cfg, fetch).check([
    { role: 'user', content: 'first' },
    { role: 'user', content: [{ type: 'text', text: 'look' }, img] },
  ]);
  expect(calls[0].body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'look' }, img] }]);
});
