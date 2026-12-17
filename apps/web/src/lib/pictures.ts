import type { ErrorCode, HotlineLine, ImageBlocked, ImageRequest, ImageResponse } from '@libertino/contracts';
import { discard, isLimit, keep, type Outcome, type UiMessage } from './chatSession';
import { readError, toLogin } from './chatClient';

// Making a picture: one request, one answer. The picture comes back to the browser and is kept only in the
// encrypted chat history on this device.

export type PictureResult =
  | { kind: 'made'; image: string; remainingToday: number }
  | { kind: 'blocked' }
  | { kind: 'crisis'; lines: HotlineLine[] }
  | { kind: 'failed'; code: ErrorCode; resetAt?: string };

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_UNPROCESSABLE = 422;

export const PICTURE_COPY: Partial<Record<ErrorCode, string>> = {
  plan_required: 'That picture model or size is part of Pro. Pick a free one to keep going.',
  safety_unavailable: "Libertino's safety check is down for a moment. Your picture wasn't counted. Try again in a minute.",
  provider_failed: "The picture maker didn't answer. Your picture wasn't counted. Try again.",
  invalid_request: "That description couldn't be used. Try a shorter one.",
  quota_exceeded: "You've used today's pictures.",
  rate_limited: 'Too many pictures at once. Wait a moment and try again.',
};

const readBlocked = async (res: Response): Promise<PictureResult> => {
  const body = (await res.clone().json().catch(() => ({}))) as Partial<ImageBlocked> & { error?: string };
  if (body.error !== 'blocked') return { kind: 'failed', ...(await readError(res)) };
  return body.reason === 'self_harm' ? { kind: 'crisis', lines: body.lines ?? [] } : { kind: 'blocked' };
};

export const createPicture = async (
  job: ImageRequest,
  accessToken: string,
  signOut: () => Promise<void> = async () => {},
  signal?: AbortSignal,
): Promise<PictureResult> => {
  const res = await fetch(`${process.env.NEXT_PUBLIC_GATEWAY_URL}/v1/images`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(job),
    signal,
  });
  if (res.status === HTTP_UNAUTHORIZED) {
    await toLogin(signOut);
    return { kind: 'failed', code: 'unauthorized' };
  }
  if (res.status === HTTP_UNPROCESSABLE) return readBlocked(res);
  if (res.status !== HTTP_OK) return { kind: 'failed', ...(await readError(res)) };
  const body = (await res.json()) as ImageResponse;
  return { kind: 'made', image: body.image, remainingToday: body.remainingToday };
};

const failed = (reply: UiMessage, code: ErrorCode, resetAt?: string): Outcome =>
  isLimit(code) && resetAt
    ? discard(reply, null, { code, resetAt, what: 'pictures' })
    : discard(reply, PICTURE_COPY[code] ?? PICTURE_COPY.provider_failed ?? null);

// What the screen, the vault and the message box get once the answer is in.
export const settlePicture = (reply: UiMessage, result: PictureResult, job: ImageRequest): Outcome => {
  const picture: UiMessage = { ...reply, kind: 'picture' };
  if (result.kind === 'made') return keep({ ...picture, made: { url: result.image, ...job } }, 'done');
  if (result.kind === 'blocked') return keep({ ...picture, content: '', abortReason: 'policy' }, 'removed');
  if (result.kind === 'crisis') return discard({ ...picture, crisis: result.lines }, null);
  return failed(picture, result.code, result.resetAt);
};
