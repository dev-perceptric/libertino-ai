import type { ChatMessage } from './chat.ts';
import { isSafetyCategory, strongestAction, type SafetyAction, type SafetyCategory } from './safety.ts';

// The parts of the safety check that do not depend on where it runs: the gateway for ordinary chats, the browser for
// sealed ones.

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type ProviderMessage = { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] };

// The words of a message, without its images.
export const textOf = (content: ProviderMessage['content']): string =>
  typeof content === 'string' ? content : content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');

// A message with pictures becomes parts: its words (if any), then each image.
export const toProvider = ({ role, content, images }: ChatMessage): ProviderMessage => {
  if (!images?.length) return { role, content };
  const parts: ContentPart[] = content.trim() ? [{ type: 'text', text: content }] : [];
  for (const url of images) parts.push({ type: 'image_url', image_url: { url } });
  return { role, content: parts };
};

export type GuardVerdict = { action: SafetyAction; categories: SafetyCategory[] };

export class GuardUnavailableError extends Error {
  constructor(message = 'safety check unavailable', cause?: unknown) {
    super(message, { cause });
    this.name = 'GuardUnavailableError';
  }
}

const GUARD_WINDOW = 6;

// Anything that is not exactly "safe" or "unsafe" + known codes counts as a guard failure.
export const parseGuardOutput = (text: string): GuardVerdict => {
  const lines = text.trim().split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length === 1 && lines[0] === 'safe') return { action: 'allow', categories: [] };
  if (lines.length !== 2 || lines[0] !== 'unsafe') throw new GuardUnavailableError('unreadable guard answer');
  const codes = lines[1].split(',').map((code) => code.trim());
  if (codes.length === 0 || !codes.every(isSafetyCategory)) throw new GuardUnavailableError('unknown guard category');
  const categories = codes as SafetyCategory[];
  return { action: strongestAction(categories), categories };
};

// Llama Guard reads whose turn to judge from the order of turns, so the window must alternate
// and start with the user: odd length when the user spoke last (input), even after a reply (output).
const asParts = (content: ProviderMessage['content']): ContentPart[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : content;

export const mergeContent = (a: ProviderMessage['content'], b: ProviderMessage['content']): ProviderMessage['content'] =>
  typeof a === 'string' && typeof b === 'string' ? `${a}\n\n${b}` : [...asParts(a), ...asParts(b)];

export const guardWindow = (conversation: ProviderMessage[]): ProviderMessage[] => {
  const merged: ProviderMessage[] = [];
  for (const m of conversation) {
    if (m.role === 'system') continue;
    const last = merged.at(-1);
    if (last && last.role === m.role) last.content = mergeContent(last.content, m.content);
    else merged.push({ role: m.role, content: m.content });
  }
  let window = merged.slice(-GUARD_WINDOW);
  while (window.length > 0 && window[0].role !== 'user') window = window.slice(1);
  return window;
};
