import type { ModelTier } from '@libertino/contracts';
import type { Config } from './config.js';
import { estimateTokens } from './tokens.js';

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type ProviderMessage = { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] };
export type RouterChunk = { type: 'text'; text: string } | { type: 'usage'; inputTokens: number; outputTokens: number };
// vision: the messages carry images, so only the vision model can answer.
export type RouterRequest = { model: ModelTier; vision?: boolean; messages: ProviderMessage[]; maxTokens: number; signal: AbortSignal };

// The words of a message, without its images.
export const textOf = (content: ProviderMessage['content']): string =>
  typeof content === 'string' ? content : content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
export type ModelRouter = { stream(req: RouterRequest): AsyncIterable<RouterChunk> };

export class ProviderFailedError extends Error {
  readonly afterFirstToken: boolean;
  constructor(afterFirstToken: boolean, cause?: unknown) {
    super(afterFirstToken ? 'provider failed mid-stream' : 'all providers failed', { cause });
    this.name = 'ProviderFailedError';
    this.afterFirstToken = afterFirstToken;
  }
}

const DEEPINFRA_URL = 'https://api.deepinfra.com/v1/openai/chat/completions';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const FIRST_BYTE_TIMEOUT_MS = 30_000;
// DeepInfra answers 429 "Model busy" for a moment when a model is full. One short wait usually clears it.
const BUSY = 429;
const BUSY_RETRY_MS = 800;

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });

type Provider = { url: string; apiKey: string; model: string; extra: Record<string, unknown>; retried?: boolean };

const providersFor = (config: Config, tier: ModelTier, vision: boolean): Provider[] => {
  if (vision) return [{ url: DEEPINFRA_URL, apiKey: config.deepinfraApiKey, model: config.visionModel, extra: {} }];
  const deepinfra: Provider = { url: DEEPINFRA_URL, apiKey: config.deepinfraApiKey, model: config.models[tier], extra: {} };
  const backup = config.openrouter;
  if (!backup) return [deepinfra];
  return [
    deepinfra,
    {
      url: OPENROUTER_URL,
      apiKey: backup.apiKey,
      model: tier === 'smart' ? backup.modelSmart : backup.modelFast,
      extra: { provider: { data_collection: 'deny', zdr: true } },
    },
  ];
};

type StreamEvent = { text?: string; usage?: { inputTokens: number; outputTokens: number } };

// Reads OpenAI-style SSE: `data: {json}` lines, ending at `data: [DONE]`.
async function* readOpenAiStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let parsed: any;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }
      if (parsed?.error) throw new Error('provider sent an error event');
      const text = parsed?.choices?.[0]?.delta?.content;
      const usage = parsed?.usage;
      yield {
        text: typeof text === 'string' && text.length > 0 ? text : undefined,
        usage: usage && typeof usage.prompt_tokens === 'number'
          ? { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens ?? 0 }
          : undefined,
      };
    }
  }
}

export const createModelRouter = (config: Config, fetchImpl: typeof fetch = fetch): ModelRouter => ({
  async *stream({ model, vision = false, messages, maxTokens, signal }) {
    let lastError: unknown;

    const queue = providersFor(config, model, vision);
    for (let i = 0; i < queue.length; i += 1) {
      const provider = queue[i];
      if (signal.aborted) throw signal.reason;

      const attempt = new AbortController();
      const onCallerAbort = () => attempt.abort(signal.reason);
      signal.addEventListener('abort', onCallerAbort, { once: true });
      const timer = setTimeout(() => attempt.abort(new Error('no first byte in time')), FIRST_BYTE_TIMEOUT_MS);
      let started = false;
      let output = '';
      let usage: StreamEvent['usage'];

      try {
        let response: Response;
        try {
          response = await fetchImpl(provider.url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${provider.apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: provider.model,
              messages,
              stream: true,
              max_tokens: maxTokens,
              stream_options: { include_usage: true },
              ...provider.extra,
            }),
            signal: attempt.signal,
          });
        } catch (error) {
          if (signal.aborted) throw error;
          lastError = error;
          continue;
        }

        if (!response.ok || !response.body) {
          await response.body?.cancel().catch(() => {});
          lastError = new Error(`provider answered ${response.status}`);
          if (response.status === BUSY && !provider.retried) {
            queue.splice(i + 1, 0, { ...provider, retried: true });
            await pause(BUSY_RETRY_MS, signal);
          }
          continue;
        }

        try {
          for await (const event of readOpenAiStream(response.body)) {
            if (event.usage) usage = event.usage;
            if (!event.text) continue;
            if (!started) {
              started = true;
              clearTimeout(timer);
            }
            output += event.text;
            yield { type: 'text', text: event.text };
          }
        } catch (error) {
          if (signal.aborted) throw error;
          if (started) throw new ProviderFailedError(true, error);
          lastError = error;
          continue;
        }

        yield usage
          ? { type: 'usage', ...usage }
          : {
              type: 'usage',
              inputTokens: messages.reduce((sum, m) => sum + estimateTokens(textOf(m.content)), 0),
              outputTokens: estimateTokens(output),
            };
        return;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onCallerAbort);
        attempt.abort();
      }
    }

    throw new ProviderFailedError(false, lastError);
  },
});
