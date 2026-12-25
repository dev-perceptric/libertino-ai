import { GuardUnavailableError, guardWindow, parseGuardOutput, type GuardVerdict, type ProviderMessage } from '@libertino/contracts';
import type { Config } from './config.js';

export { GuardUnavailableError, guardWindow, parseGuardOutput, type GuardVerdict };

export type Guard = { check(conversation: ProviderMessage[]): Promise<GuardVerdict> };

const GUARD_URL = 'https://api.deepinfra.com/v1/openai/chat/completions';
const GUARD_TIMEOUT_MS = 10_000;
const GUARD_ATTEMPTS = 2;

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
