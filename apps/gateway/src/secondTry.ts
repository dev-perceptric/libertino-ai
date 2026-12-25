import { isRefusal, REFUSAL_LIMITS, type ModelTier } from '@libertino/contracts';
import { ProviderFailedError, type ModelRouter, type RouterRequest } from './router.js';

// Models differ in what they turn down, so a request our safety check allows gets a second model when the first one
// refuses or comes back blank. The opening of a reply is held until it is clear which it is, so nobody sees the switch.
// The second model gets the same rules, and if it says no as well, the first answer stands.

export type ReplyChunk =
  | { type: 'text'; text: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'answered_by'; model: ModelTier };

export const secondModelFor = (model: ModelTier): ModelTier => (model === 'glm-flash' ? 'gpt-oss' : 'glm-flash');

const undecided = (text: string): boolean => text.trim().length < REFUSAL_LIMITS.opening || isRefusal(text);
const failed = (text: string): boolean => text.trim().length === 0 || isRefusal(text);

export async function* streamWithSecondTry(router: ModelRouter, request: RouterRequest): AsyncGenerator<ReplyChunk> {
  let inputTokens = 0;
  let outputTokens = 0;
  let sawUsage = false;

  // Yields the reply once it is clearly a real one. Returns what was held back if it never was.
  async function* attempt(model: ModelTier): AsyncGenerator<ReplyChunk, string | null> {
    const pieces: string[] = [];
    let held = '';
    let open = false;
    const release = function* (): Generator<ReplyChunk> {
      open = true;
      if (model !== request.model) yield { type: 'answered_by', model };
      for (const text of pieces) yield { type: 'text', text };
    };
    try {
      for await (const chunk of router.stream({ ...request, model })) {
        if (chunk.type === 'usage') {
          sawUsage = true;
          inputTokens += chunk.inputTokens;
          outputTokens += chunk.outputTokens;
        } else if (open) {
          yield chunk;
        } else {
          pieces.push(chunk.text);
          held += chunk.text;
          if (!undecided(held)) yield* release();
        }
      }
    } catch (error) {
      if (error instanceof ProviderFailedError && error.afterFirstToken && !open && !failed(held)) yield* release();
      throw error;
    }
    if (open) return null;
    if (failed(held)) return held;
    yield* release();
    return null;
  }

  const first = yield* attempt(request.model);
  if (first !== null) {
    let second: string | null;
    try {
      second = yield* attempt(secondModelFor(request.model));
    } catch (error) {
      // The backup being down must not cost the person the answer they already had.
      if (!(error instanceof ProviderFailedError) || error.afterFirstToken) throw error;
      second = '';
    }
    const text = first || second;
    if (second !== null && text) yield { type: 'text', text };
  }
  if (sawUsage) yield { type: 'usage', inputTokens, outputTokens };
}
