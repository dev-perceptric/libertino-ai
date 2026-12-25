import { mergeContent, textOf, type ProviderMessage } from './guardRules.ts';

// A model that sees its own earlier refusal tends to repeat it, even when the request is one our rules allow. So its past
// refusals are left out of what it is sent. Everything the person wrote stays, and the safety check still reads the
// whole chat, so nothing our rules forbid gets easier.

// A refusal says so in its opening and is short. Counted in characters.
export const REFUSAL_LIMITS = { opening: 220, longest: 900 };
const REFUSAL = new RegExp(
  [
    "\\b(i|we)('m| am)? ?(really |very |so )?(sorry|afraid)?,? ?(but )?(i )?(can't|cannot|can not|won't|will not|'m unable|am unable|'m not able|am not able|unable)\\b.{0,60}\\b(help|assist|fulfil|fulfill|write|create|provide|comply|continue|generate|produce|do that|with that|that request|this request)",
    '^(rất |thành thật )?((tôi|mình|em) )?((rất |thành thật )?(xin lỗi|tiếc).{0,60})?(không thể|không được phép) (giúp|hỗ trợ|viết|đáp ứng|thực hiện|cung cấp|tạo|tiếp tục|làm)',
  ].join('|'),
  'i',
);

export const isRefusal = (text: string): boolean => {
  const plain = text.trim().replaceAll('’', "'");
  return plain.length <= REFUSAL_LIMITS.longest && REFUSAL.test(plain.slice(0, REFUSAL_LIMITS.opening).replace(/\s+/g, ' '));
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
