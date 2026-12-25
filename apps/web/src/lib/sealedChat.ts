import {
  BASE_SYSTEM_PROMPT,
  CHAT_SAMPLING,
  CRISIS_SYSTEM_PROMPT,
  PLAN_LIMITS,
  SEALED_CHECK_EVERY_CHARS,
  SEALED_MODELS,
  SEALED_REMAINING_HEADER,
  fitContext,
  hotlinesFor,
  toProvider,
  withoutRefusals,
  type ChatMessage,
  type GuardVerdict,
  type Plan,
  type ProviderMessage,
  type SealedModelId,
  type SseEvent,
} from '@libertino/contracts';
import { readError, toLogin } from './chatClient';
import { readOpenAiStream } from './openAiStream';
import { SealFailedError, sealedFetch, type SealedCall } from './seal';
import { createSealedGuard } from './sealedGuard';

// One sealed message, start to finish: check it, send it, stream the answer, check the answer. It reports the same
// events as an ordinary chat, so the screen does not care which way a message went.

export type SealedRequest = { messages: ChatMessage[]; model: SealedModelId; plan: Plan; country: string | null };

const UNAUTHORIZED = 401;

export const sealedModel = (id: SealedModelId, withPictures: boolean) => {
  const picked = SEALED_MODELS.find((m) => m.id === id) ?? SEALED_MODELS[0];
  return withPictures && !picked.images ? (SEALED_MODELS.find((m) => m.images && !m.pro) ?? picked) : picked;
};

export const streamSealedChat = async (
  { messages, model, plan, country }: SealedRequest,
  accessToken: string,
  onEvent: (e: SseEvent) => void,
  signal: AbortSignal,
  signOut: () => Promise<void> = async () => {},
  call: (request: SealedCall) => Promise<Response> = sealedFetch,
): Promise<void> => {
  const limits = PLAN_LIMITS[plan];
  const fitted = fitContext(messages, limits.maxContextTokens);
  const conversation = fitted.map(toProvider);
  const check = createSealedGuard(call, accessToken);
  // Stops the answer when the person presses Stop or a check fails it.
  const upstream = new AbortController();
  signal.addEventListener('abort', () => upstream.abort(), { once: true });

  let crisisShown = false;
  const showCrisis = () => {
    if (crisisShown) return;
    crisisShown = true;
    onEvent({ type: 'crisis', country, lines: hotlinesFor(country) });
  };
  const checkFailed = (error: unknown) => onEvent({ type: 'error', code: error instanceof SealFailedError ? 'seal_failed' : 'safety_unavailable' });

  let input: GuardVerdict;
  try {
    input = await check(conversation);
  } catch (error) {
    if (!signal.aborted) checkFailed(error);
    return;
  }
  if (signal.aborted) return;
  if (input.action === 'block') {
    onEvent({ type: 'abort', reason: 'policy' });
    onEvent({ type: 'done', inputTokens: 0, outputTokens: 0 });
    return;
  }
  const system: ProviderMessage[] = [{ role: 'system', content: BASE_SYSTEM_PROMPT }];
  if (input.action === 'crisis') {
    showCrisis();
    system.push({ role: 'system', content: CRISIS_SYSTEM_PROMPT });
  }

  const { provider } = sealedModel(model, fitted.some((m) => Boolean(m.images?.length)));
  let res: Response;
  try {
    res = await call({
      path: 'v1/chat/completions',
      model: provider,
      body: JSON.stringify({ model: provider, messages: [...system, ...(input.action === 'crisis' ? conversation : withoutRefusals(conversation))], stream: true, max_tokens: limits.maxOutputTokens, ...CHAT_SAMPLING }),
      accessToken,
      signal: upstream.signal,
    });
  } catch (error) {
    if (!signal.aborted) onEvent({ type: 'error', code: error instanceof SealFailedError ? 'seal_failed' : 'provider_failed' });
    return;
  }
  if (res.status === UNAUTHORIZED) {
    await toLogin(signOut);
    return;
  }
  if (!res.ok || !res.body) {
    onEvent({ type: 'error', ...(await readError(res)) });
    return;
  }
  const left = res.headers.get(SEALED_REMAINING_HEADER);
  const remainingToday = left === null ? undefined : Number(left);

  let reply = '';
  let stopped = false;
  let checkedUpTo = 0;
  let running: Promise<void> | null = null;
  // Never throws: a check that can't run stops the answer.
  const checkReply = async (soFar: string): Promise<void> => {
    try {
      const verdict = await check([...conversation, { role: 'assistant', content: soFar }]);
      if (stopped || signal.aborted || verdict.action === 'allow') return;
      stopped = true;
      upstream.abort();
      onEvent({ type: 'abort', reason: verdict.action === 'crisis' ? 'self_harm' : 'policy' });
      if (verdict.action === 'crisis') showCrisis();
    } catch (error) {
      if (stopped || signal.aborted) return;
      stopped = true;
      upstream.abort();
      checkFailed(error);
    }
  };

  try {
    for await (const text of readOpenAiStream(res.body)) {
      if (stopped || signal.aborted) break;
      reply += text;
      onEvent({ type: 'delta', text });
      if (!running && reply.length - checkedUpTo >= SEALED_CHECK_EVERY_CHARS) {
        checkedUpTo = reply.length;
        running = checkReply(reply).finally(() => {
          running = null;
        });
      }
    }
  } catch {
    if (!stopped && !signal.aborted) onEvent({ type: 'error', code: 'provider_failed' });
  }
  if (running) await running;
  if (signal.aborted) return;
  if (!stopped && reply.length > checkedUpTo) await checkReply(reply);
  if (!stopped && reply.length === 0) onEvent({ type: 'error', code: 'empty_reply' });
  onEvent({ type: 'done', inputTokens: 0, outputTokens: 0, ...(remainingToday === undefined ? {} : { remainingToday }) });
};
