import type { ChatMessage } from '@libertino/contracts';

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

// A rough flat cost per picture, so long photo threads still fit the plan's context.
export const IMAGE_TOKENS = 1000;
const messageTokens = (m: ChatMessage, content = m.content): number => estimateTokens(content) + (m.images?.length ?? 0) * IMAGE_TOKENS;

// Keeps the newest messages that fit. The last message always stays; if it alone is too long,
// its start is cut so the end (the actual question) survives.
export const fitContext = (messages: ChatMessage[], maxTokens: number): ChatMessage[] => {
  if (messages.length === 0) return [];
  const last = messages[messages.length - 1];
  const textRoom = Math.max(0, maxTokens - (last.images?.length ?? 0) * IMAGE_TOKENS);
  const lastContent = estimateTokens(last.content) > textRoom ? last.content.slice(-textRoom * 4) : last.content;
  const kept: ChatMessage[] = [{ ...last, content: lastContent }];
  let used = messageTokens(last, lastContent);

  for (let i = messages.length - 2; i >= 0; i--) {
    const cost = messageTokens(messages[i]);
    if (used + cost > maxTokens) break;
    kept.unshift(messages[i]);
    used += cost;
  }
  return kept;
};
