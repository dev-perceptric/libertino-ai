import { isSafetyCategory, strongestAction, type SafetyAction, type SafetyCategory } from '@libertino/contracts';
import type { Config } from './config.js';
import type { ContentPart, ProviderMessage } from './router.js';

export type GuardVerdict = { action: SafetyAction; categories: SafetyCategory[] };
export type Guard = { check(conversation: ProviderMessage[]): Promise<GuardVerdict> };

export class GuardUnavailableError extends Error {
  constructor(message = 'safety check unavailable', cause?: unknown) {
    super(message, { cause });
    this.name = 'GuardUnavailableError';
  }
}

const GUARD_URL = 'https://api.deepinfra.com/v1/openai/chat/completions';
const GUARD_TIMEOUT_MS = 10_000;
const GUARD_ATTEMPTS = 2;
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

const merge = (a: ProviderMessage['content'], b: ProviderMessage['content']): ProviderMessage['content'] =>
  typeof a === 'string' && typeof b === 'string' ? `${a}\n\n${b}` : [...asParts(a), ...asParts(b)];

export const guardWindow = (conversation: ProviderMessage[]): ProviderMessage[] => {
  const merged: ProviderMessage[] = [];
  for (const m of conversation) {
    if (m.role === 'system') continue;
    const last = merged.at(-1);
    if (last && last.role === m.role) last.content = merge(last.content, m.content);
    else merged.push({ role: m.role, content: m.content });
  }
  let window = merged.slice(-GUARD_WINDOW);
  while (window.length > 0 && window[0].role !== 'user') window = window.slice(1);
  return window;
};

export const createGuard = (config: Config, fetchImpl: typeof fetch = fetch): Guard => ({
  async check(conversation) {
    const messages = guardWindow(conversation);
    let lastError: unknown;
    for (let attempt = 0; attempt < GUARD_ATTEMPTS; attempt++) {
      try {
        const response = await fetchImpl(GUARD_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.deepinfraApiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: config.guardModel, messages, temperature: 0, max_tokens: 20 }),
          signal: AbortSignal.timeout(GUARD_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`guard answered ${response.status}`);
        const data: any = await response.json();
        return parseGuardOutput(String(data?.choices?.[0]?.message?.content ?? ''));
      } catch (error) {
        lastError = error;
      }
    }
    throw new GuardUnavailableError('safety check unavailable', lastError);
  },
});
