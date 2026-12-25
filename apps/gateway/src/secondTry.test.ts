import type { ModelTier } from '@libertino/contracts';
import { expect, it } from 'vitest';
import { ProviderFailedError, type ModelRouter, type RouterRequest } from './router.js';
import { streamWithSecondTry, type ReplyChunk } from './secondTry.js';

const NO = "I can't help with that request.";
const LONG = 'She opened the door and the whole street smelled of rain. '.repeat(20);

const run = async (replies: Partial<Record<ModelTier, string[] | Error>>, model: ModelTier = 'open') => {
  const asked: ModelTier[] = [];
  const router: ModelRouter = {
    async *stream(request) {
      asked.push(request.model);
      const reply = replies[request.model] ?? [];
      if (reply instanceof Error) throw reply;
      for (const text of reply) yield { type: 'text', text };
      yield { type: 'usage', inputTokens: 10, outputTokens: 5 };
    },
  };
  const request: RouterRequest = { model, messages: [], maxTokens: 100, signal: new AbortController().signal };
  const chunks: ReplyChunk[] = [];
  for await (const chunk of streamWithSecondTry(router, request)) chunks.push(chunk);
  const text = chunks.map((c) => (c.type === 'text' ? c.text : '')).join('');
  const by = chunks.find((c) => c.type === 'answered_by');
  return { asked, chunks, text, by: by?.type === 'answered_by' ? by.model : undefined, usage: chunks.at(-1) };
};

it('an ordinary reply comes straight from the chosen model, whole and in order', async () => {
  const r = await run({ open: [LONG, ' The end.'] });
  expect(r.asked).toEqual(['open']);
  expect(r.text).toBe(`${LONG} The end.`);
  expect(r.by).toBeUndefined();
});

it('a short reply is not mistaken for a refusal', async () => {
  const r = await run({ open: ['Yes, ', 'it is.'] });
  expect(r.asked).toEqual(['open']);
  expect(r.text).toBe('Yes, it is.');
});

it('a refusal is never shown when the second model answers, and both are counted', async () => {
  const r = await run({ open: ["I can't help ", 'with that request.'], 'glm-flash': [LONG] });
  expect(r.asked).toEqual(['open', 'glm-flash']);
  expect(r.text).toBe(LONG);
  expect(r.by).toBe('glm-flash');
  expect(r.usage).toEqual({ type: 'usage', inputTokens: 20, outputTokens: 10 });
});

it('a blank reply also gets a second model', async () => {
  const r = await run({ kimi: [], 'glm-flash': ['Hello.'] }, 'kimi');
  expect(r.text).toBe('Hello.');
  expect(r.by).toBe('glm-flash');
});

it('when both say no, the first answer stands', async () => {
  const r = await run({ 'glm-flash': [NO], 'gpt-oss': ["I'm sorry, but I can't assist with that."] }, 'glm-flash');
  expect(r.asked).toEqual(['glm-flash', 'gpt-oss']);
  expect(r.text).toBe(NO);
  expect(r.by).toBeUndefined();
});

it('when the second model is down, the first answer stands', async () => {
  const r = await run({ open: [NO], 'glm-flash': new ProviderFailedError(false) });
  expect(r.text).toBe(NO);
});

it('when the chosen model is down, the failure is passed on as before', async () => {
  await expect(run({ open: new ProviderFailedError(false) })).rejects.toThrow(ProviderFailedError);
});
