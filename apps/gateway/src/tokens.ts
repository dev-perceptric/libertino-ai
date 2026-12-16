import type { ChatMessage } from '@libertino/contracts';

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

// Keeps the newest messages that fit. The last message always stays; if it alone is too long,
// its start is cut so the end (the actual question) survives.
export const fitContext = (messages: ChatMessage[], maxTokens: number): ChatMessage[] => {
  if (messages.length === 0) return [];
  const last = messages[messages.length - 1];
  const lastContent = estimateTokens(last.content) > maxTokens ? last.content.slice(-maxTokens * 4) : last.content;
  const kept: ChatMessage[] = [{ ...last, content: lastContent }];
  let used = estimateTokens(lastContent);

  for (let i = messages.length - 2; i >= 0; i--) {
    const cost = estimateTokens(messages[i].content);
    if (used + cost > maxTokens) break;
    kept.unshift(messages[i]);
    used += cost;
  }
  return kept;
};
