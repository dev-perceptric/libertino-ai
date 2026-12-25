import { MAX_IMAGES_PER_REQUEST, type ModelTier, type ChatMessage, type ErrorCode, type HotlineLine, type ImageModelId, type ImageSizeId, type SseEvent } from '@libertino/contracts';
import { type AttachedFile, type Attachments, type MadePicture, type StoredMessage, NO_ATTACHMENTS, withFiles } from './attachments';

// The pure rules for one send: what the request carries, how events change the reply,
// and what the screen, the vault and the composer get once the stream ends.

export const MAX_SENT_MESSAGES = 200;

export type UiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  files?: AttachedFile[];
  status: 'done' | 'streaming' | 'cut_off' | 'removed';
  abortReason?: 'policy' | 'self_harm';
  crisis?: HotlineLine[];
  // The model that wrote this reply, when it wasn't the one picked. On screen only.
  answeredBy?: ModelTier;
  // Shown on screen only: never saved, never sent back to the AI.
  local?: boolean;
  // A reply that is (or will be) a picture made from the message before it.
  kind?: 'picture';
  made?: MadePicture;
};

// What the AI reads in place of a picture it can't see again.
export const PICTURE_NOTE = '[Libertino made a picture for this request.]';

export type Failure = { code: ErrorCode; resetAt?: string };
export type Limited = { code: 'quota_exceeded' | 'rate_limited'; resetAt: string; what?: 'pictures' };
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
  plan_required: 'That model is part of Pro. Pick a free model to keep chatting.',
  safety_unavailable: "Libertino's safety check is down for a moment. Your message wasn't counted. Try again in a minute.",
  provider_failed: "The AI didn't answer. Your message wasn't counted. Try again.",
  invalid_request: "That message couldn't be sent. Try shortening it.",
  quota_exceeded: "You've used today's messages.",
  rate_limited: 'Too many messages at once. Wait a moment and try again.',
  seal_failed: "Libertino couldn't confirm the AI's hardware is sealed, so it stopped. Try again in a minute.",
  empty_reply: 'The AI came back with no words. Try again, or pick another model.',
};
export const SAFETY_MID_REPLY = 'The safety check went down mid-reply, so this reply was removed. Try again in a minute.';
export const DROPPED_CUT_OFF = 'The connection dropped, so the reply was cut off.';
export const DROPPED_EMPTY = 'The connection dropped. Try again.';

const carries = (m: { content: string; images?: string[]; files?: AttachedFile[]; made?: MadePicture }): boolean =>
  m.content.length > 0 || Boolean(m.images?.length) || Boolean(m.files?.length) || Boolean(m.made);

const toStoredOne = ({ role, content, images, files, made }: UiMessage): StoredMessage => ({
  role,
  content,
  ...(images?.length ? { images } : {}),
  ...(files?.length ? { files } : {}),
  ...(made ? { made } : {}),
});

export const toStored = (messages: UiMessage[]): StoredMessage[] =>
  messages.filter((m) => !m.local && m.status !== 'removed' && carries(m)).map(toStoredOne);

export const fromStored = (messages: StoredMessage[]): UiMessage[] =>
  messages.map((m) => ({ id: crypto.randomUUID(), ...m, ...(m.made ? { kind: 'picture' as const } : {}), status: 'done' }));

const droppedNote = (count: number): string =>
  count === 1 ? '[1 picture not shown again]' : `[${count} pictures not shown again]`;

// Files become text. Pictures cost the most, so only the newest ones are sent; an old
// message that was only pictures keeps a short note so the turn order still makes sense.
const toRequest = (m: StoredMessage, imageRoom: number): { message: ChatMessage; used: number } => {
  if (m.made) return { message: { role: m.role, content: m.content || PICTURE_NOTE }, used: 0 };
  const content = withFiles(m.content, m.files);
  const all = m.images ?? [];
  const kept = imageRoom >= all.length ? all : all.slice(all.length - imageRoom);
  const body = content || (kept.length === 0 && all.length > 0 ? droppedNote(all.length) : content);
  return { message: { role: m.role, content: body, ...(kept.length ? { images: kept } : {}) }, used: kept.length };
};

export const requestMessages = (history: StoredMessage[], text: string, attach: Attachments = NO_ATTACHMENTS): ChatMessage[] => {
  const latest: StoredMessage = {
    role: 'user',
    content: text,
    ...(attach.images.length ? { images: attach.images } : {}),
    ...(attach.files.length ? { files: attach.files } : {}),
  };
  const recent = [...history, latest].slice(-MAX_SENT_MESSAGES);
  const recentUsers = recent.slice(recent.findIndex((m) => m.role === 'user'));
  let room = MAX_IMAGES_PER_REQUEST;
  const out: ChatMessage[] = [];
  for (let i = recentUsers.length - 1; i >= 0; i -= 1) {
    const { message, used } = toRequest(recentUsers[i], room);
    room -= used;
    out.unshift(message);
  }
  return out;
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
  done: (turn, e) => ({
    ...turn,
    reply: e.answeredBy ? { ...turn.reply, answeredBy: e.answeredBy } : turn.reply,
    finished: true,
    remainingToday: e.remainingToday,
  }),
};

export const applyEvent = <E extends SseEvent>(turn: Turn, e: E): Turn =>
  (HANDLERS[e.type] as (turn: Turn, e: E) => Turn)(turn, e);

export const isLimit = (code: ErrorCode): code is Limited['code'] => code === 'quota_exceeded' || code === 'rate_limited';

export const keep = (reply: UiMessage, status: UiMessage['status'], notice: string | null = null): Outcome => ({
  show: true,
  save: true,
  restoreDraft: false,
  reply: { ...reply, status },
  notice,
});

// Nothing usable came back. The draft returns to the box, unless the reply carried
// hotlines: then the turn stays on screen (unsaved) so the person still sees them.
export const discard = (reply: UiMessage, notice: string | null, limited?: Limited): Outcome =>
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

export type PictureChoice = { model: ImageModelId; size: ImageSizeId };
export type ResendPoint = { before: UiMessage[]; text: string; attach: Attachments; picture?: PictureChoice };

export const retryPoint = (messages: UiMessage[], replyIndex: number): ResendPoint | null => {
  const prompt = messages[replyIndex - 1];
  const reply = messages[replyIndex];
  if (!prompt || prompt.role !== 'user' || !reply) return null;
  return {
    before: messages.slice(0, replyIndex - 1),
    text: prompt.content,
    attach: { images: prompt.images ?? [], files: prompt.files ?? [] },
    ...(reply.made ? { picture: { model: reply.made.model, size: reply.made.size } } : {}),
  };
};

export const editPoint = (messages: UiMessage[], userIndex: number): UiMessage[] => messages.slice(0, userIndex);

export const deleteExchange = (messages: UiMessage[], replyIndex: number): UiMessage[] => {
  const hasPrompt = messages[replyIndex - 1]?.role === 'user';
  const start = hasPrompt ? replyIndex - 1 : replyIndex;
  return [...messages.slice(0, start), ...messages.slice(replyIndex + 1)];
};
