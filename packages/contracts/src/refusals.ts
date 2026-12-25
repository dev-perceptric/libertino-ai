import { mergeContent, textOf, type ProviderMessage } from './guardRules.ts';

// A model that sees its own earlier refusal tends to repeat it, even when the request is one our rules allow. So its past
// refusals are left out of what it is sent. Everything the person wrote stays, and the safety check still reads the
// whole chat, so nothing our rules forbid gets easier.

const LONGEST_REFUSAL = 900;
const OPENING = 220;
const REFUSAL = new RegExp(
  [
    "\\b(i|we)('m| am)? ?(really |very |so )?(sorry|afraid)?,? ?(but )?(i )?(can't|cannot|can not|won't|will not|'m unable|am unable|'m not able|am not able|unable)\\b.{0,60}\\b(help|assist|fulfil|fulfill|write|create|provide|comply|continue|generate|produce|do that|with that|that request|this request)",
    '^không thể|^(tôi )?(rất )?(xin lỗi|không thể)',
  ].join('|'),
  'i',
);

export const isRefusal = (text: string): boolean => {
  const plain = text.trim().replaceAll('’', "'");
  return plain.length <= LONGEST_REFUSAL && REFUSAL.test(plain.slice(0, OPENING).replace(/\s+/g, ' '));
};

export const withoutRefusals = (conversation: ProviderMessage[]): ProviderMessage[] => {
  const kept: ProviderMessage[] = [];
  for (const m of conversation) {
    if (m.role === 'assistant' && isRefusal(textOf(m.content))) continue;
    const last = kept.at(-1);
    // Turns must alternate, so two messages with a refusal between them become one.
    if (last && last.role === m.role) kept[kept.length - 1] = { role: m.role, content: mergeContent(last.content, m.content) };
    else kept.push(m);
  }
  return kept;
};
