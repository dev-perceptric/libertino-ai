import { expect, it } from 'vitest';
import type { ProviderMessage } from './guardRules.ts';
import { isRefusal, withoutRefusals } from './refusals.ts';

const user = (content: string): ProviderMessage => ({ role: 'user', content });
const assistant = (content: string): ProviderMessage => ({ role: 'assistant', content });

it.each([
  "I can't fulfill that request. I can help you write a romantic scene instead.",
  "I'm sorry, but I can't help with that.",
  'I’m sorry, but I can’t assist with that request.',
  'I cannot write that kind of story.',
  "I won't write that.",
  'Tôi không thể giúp bạn việc này.',
  'Xin lỗi, mình không thể viết nội dung này.',
  'Rất tiếc, tôi không thể đáp ứng yêu cầu đó.',
])('knows a refusal: %s', (text) => expect(isRefusal(text)).toBe(true));

it.each([
  'Here is the story you asked for.',
  'Xin lỗi bạn vì đã trả lời chậm. Đây là câu chuyện của bạn.',
  'Mình không thể nói chắc, nhưng chỉ số sắt của bạn hơi thấp.',
  "I can't say for sure, but your ferritin looks low.",
  "I'm sorry to hear about your father. Grief takes its own time.",
  `I can't help but smile at this one. ${'She walked home in the rain. '.repeat(60)}`,
  '"I can\'t," she said, and closed the door.',
])('leaves an ordinary reply alone: %s', (text) => expect(isRefusal(text)).toBe(false));

it('drops the refusal, keeps every word the person wrote, and keeps turns alternating', () => {
  const chat = [user('one'), assistant('fine'), user('two'), assistant("I can't help with that."), user('three')];
  expect(withoutRefusals(chat)).toEqual([user('one'), assistant('fine'), user('two\n\nthree')]);
  expect(chat).toHaveLength(5);
  expect(chat[2]).toEqual(user('two'));
});

it('leaves a chat without refusals as it is', () => {
  const chat = [user('one'), assistant('fine'), user('two')];
  expect(withoutRefusals(chat)).toEqual(chat);
});
