import type { ChatMessage, ErrorCode, HotlineLine, SseEvent } from '@libertino/contracts';

// The pure rules for one send: what the request carries, how events change the reply,
// and what the screen, the vault and the composer get once the stream ends.

export const MAX_SENT_MESSAGES = 200;

export type UiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'done' | 'streaming' | 'cut_off' | 'removed';
  abortReason?: 'policy' | 'self_harm';
  crisis?: HotlineLine[];
  // Shown on screen only: never saved, never sent back to the AI.
  local?: boolean;
};

export type Failure = { code: ErrorCode; resetAt?: string };
export type Limited = { code: 'quota_exceeded' | 'rate_limited'; resetAt: string };
export type Turn = { reply: UiMessage; failure: Failure | null; finished: boolean; remainingToday?: number };
export type Ending = { dropped: boolean; stopped: boolean };
export type Outcome = {
  show: boolean;
  save: boolean;
  restoreDraft: boolean;
  reply: UiMessage;
  notice: string | null;
  limited?: Limited;
};

export const ERROR_COPY: Partial<Record<ErrorCode, string>> = {
  plan_required: 'Smart is part of Pro. Switch to Fast to keep chatting.',
  safety_unavailable: "Libertino's safety check is down for a moment. Your message wasn't counted. Try again in a minute.",
  provider_failed: "The AI didn't answer. Your message wasn't counted. Try again.",
  invalid_request: "That message couldn't be sent. Try shortening it.",
  quota_exceeded: "You've used today's messages.",
  rate_limited: 'Too many messages at once. Wait a moment and try again.',
};
export const SAFETY_MID_REPLY = 'The safety check went down mid-reply, so this reply was removed. Try again in a minute.';
export const DROPPED_CUT_OFF = 'The connection dropped, so the reply was cut off.';
export const DROPPED_EMPTY = 'The connection dropped. Try again.';

export const toStored = (messages: UiMessage[]): ChatMessage[] =>
  messages.filter((m) => !m.local && m.status !== 'removed' && m.content).map(({ role, content }) => ({ role, content }));

export const fromStored = (messages: ChatMessage[]): UiMessage[] =>
  messages.map((m) => ({ id: crypto.randomUUID(), role: m.role, content: m.content, status: 'done' }));

export const requestMessages = (history: ChatMessage[], text: string): ChatMessage[] => {
  const recent = [...history, { role: 'user' as const, content: text }].slice(-MAX_SENT_MESSAGES);
  const firstUser = recent.findIndex((m) => m.role === 'user');
  return recent.slice(firstUser);
};

export const startTurn = (): Turn => ({
  reply: { id: crypto.randomUUID(), role: 'assistant', content: '', status: 'streaming' },
  failure: null,
  finished: false,
});

type Handlers = { [K in SseEvent['type']]: (turn: Turn, e: Extract<SseEvent, { type: K }>) => Turn };

const HANDLERS: Handlers = {
  delta: (turn, e) =>
    turn.reply.status === 'streaming' ? { ...turn, reply: { ...turn.reply, content: turn.reply.content + e.text } } : turn,
  crisis: (turn, e) => ({ ...turn, reply: { ...turn.reply, crisis: e.lines } }),
  abort: (turn, e) => ({ ...turn, reply: { ...turn.reply, content: '', status: 'removed', abortReason: e.reason } }),
  error: (turn, e) => ({ ...turn, failure: { code: e.code, resetAt: e.resetAt } }),
  done: (turn, e) => ({ ...turn, finished: true, remainingToday: e.remainingToday }),
};

export const applyEvent = <E extends SseEvent>(turn: Turn, e: E): Turn =>
  (HANDLERS[e.type] as (turn: Turn, e: E) => Turn)(turn, e);

const isLimit = (code: ErrorCode): code is Limited['code'] => code === 'quota_exceeded' || code === 'rate_limited';

const keep = (reply: UiMessage, status: UiMessage['status'], notice: string | null = null): Outcome => ({
  show: true,
  save: true,
  restoreDraft: false,
  reply: { ...reply, status },
  notice,
});

// Nothing usable came back. The draft returns to the box, unless the reply carried
// hotlines: then the turn stays on screen (unsaved) so the person still sees them.
const discard = (reply: UiMessage, notice: string | null, limited?: Limited): Outcome =>
  reply.crisis
    ? { show: true, save: false, restoreDraft: false, reply: { ...reply, content: '', status: 'done', local: true }, notice, limited }
    : { show: false, save: false, restoreDraft: true, reply, notice, limited };

export const settle = (turn: Turn, ending: Ending): Outcome => {
  const { reply, failure } = turn;
  const hasText = reply.content.length > 0;

  if (reply.status === 'removed' && reply.abortReason) return keep(reply, 'removed');
  if (ending.stopped) return hasText ? keep(reply, 'cut_off') : discard(reply, null);

  if (failure) {
    if (isLimit(failure.code)) {
      return failure.resetAt
        ? discard(reply, null, { code: failure.code, resetAt: failure.resetAt })
        : discard(reply, ERROR_COPY[failure.code] ?? null);
    }
    if (failure.code === 'safety_unavailable' && hasText) return discard(reply, SAFETY_MID_REPLY);
    if (hasText) return keep(reply, 'cut_off');
    return discard(reply, ERROR_COPY[failure.code] ?? ERROR_COPY.provider_failed ?? null);
  }

  if (turn.finished) return keep(reply, 'done');
  return hasText ? keep(reply, 'cut_off', DROPPED_CUT_OFF) : discard(reply, DROPPED_EMPTY);
};

// Message actions. Each returns the history a resend starts from, so the thread
// always alternates user, assistant, user, assistant.

export const retryPoint = (messages: UiMessage[], replyIndex: number): { before: UiMessage[]; text: string } | null => {
  const prompt = messages[replyIndex - 1];
  if (!prompt || prompt.role !== 'user') return null;
  return { before: messages.slice(0, replyIndex - 1), text: prompt.content };
};

export const editPoint = (messages: UiMessage[], userIndex: number): UiMessage[] => messages.slice(0, userIndex);

export const deleteExchange = (messages: UiMessage[], replyIndex: number): UiMessage[] => {
  const hasPrompt = messages[replyIndex - 1]?.role === 'user';
  const start = hasPrompt ? replyIndex - 1 : replyIndex;
  return [...messages.slice(0, start), ...messages.slice(replyIndex + 1)];
};
