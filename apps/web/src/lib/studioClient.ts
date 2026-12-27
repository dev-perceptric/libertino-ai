import type { Creation, CreationList, CreditAmount, RedirectResponse, StudioInfo } from '@libertino/contracts';
import { PAYMENT_FAILED } from './billingClient';

// Talks to the gateway's studio routes: the balance, top-ups, the gallery and uploads.

export type PayWay = 'card' | 'crypto';

export const UPLOAD_FAILED = 'We couldn’t add that file. Please try again in a minute.';

const call = (path: string, token: string, init: RequestInit = {}) =>
  fetch(`${process.env.NEXT_PUBLIC_GATEWAY_URL}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } }).catch(() => null);

// Null when it can't be read.
const read = async <T>(path: string, token: string): Promise<T | null> => {
  const res = await call(path, token);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
};

export const getStudio = (token: string) => read<StudioInfo>('/v1/studio', token);

export const getCreations = (token: string, before?: string) => read<CreationList>(`/v1/studio/creations${before ? `?before=${encodeURIComponent(before)}` : ''}`, token);

export const removeCreation = async (id: string, token: string): Promise<boolean> => Boolean((await call(`/v1/studio/creations/${id}`, token, { method: 'DELETE' }))?.ok);

// Returns the payment page to go to, or throws PAYMENT_FAILED.
export const buyCredits = async (dollars: CreditAmount, way: PayWay, token: string): Promise<string> => {
  const res = await call('/v1/studio/credits', token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dollars, way }) });
  const body = res?.ok ? ((await res.json().catch(() => ({}))) as Partial<RedirectResponse>) : {};
  if (!body.url) throw new Error(PAYMENT_FAILED);
  return body.url;
};

// The studio answers in plain words when a file can't be used, so those are shown as they are.
export const uploadFile = async (file: Blob, token: string): Promise<Creation> => {
  const res = await call('/v1/studio/upload', token, { method: 'POST', body: file });
  const body = (await res?.json().catch(() => null)) as (Creation & { message?: string }) | null;
  if (!res?.ok || !body) throw new Error(body?.message ?? UPLOAD_FAILED);
  return body;
};
