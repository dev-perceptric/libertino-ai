import type { ModelTier } from './chat.ts';
import type { HotlineLine } from './hotlines.ts';

export type ErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'plan_required'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'safety_unavailable'
  | 'provider_failed'
  // Sealed chat only: Tinfoil's hardware could not be verified, so nothing was sent.
  | 'seal_failed'
  // Sealed chat only: the AI answered with no words.
  | 'empty_reply';

export type SseEvent =
  | { type: 'delta'; text: string }
  | { type: 'crisis'; country: string | null; lines: HotlineLine[] }
  | { type: 'abort'; reason: 'policy' | 'self_harm' }
  // answeredBy: set when another model wrote the reply because the chosen one refused or came back blank.
  | { type: 'done'; inputTokens: number; outputTokens: number; remainingToday?: number; answeredBy?: ModelTier }
  | { type: 'error'; code: ErrorCode; resetAt?: string };

type SseParser = { push(chunk: string): void };

const parseBlock = (block: string): SseEvent | null => {
  let eventName: string | undefined;
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
  }
  if (dataLines.length === 0) return null;
  const data = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
  return { ...data, type: eventName ?? data.type } as SseEvent;
};

export const createSseParser = (onEvent: (event: SseEvent) => void): SseParser => {
  let buffer = '';
  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = parseBlock(block);
        if (event) onEvent(event);
        boundary = buffer.indexOf('\n\n');
      }
    },
  };
};
