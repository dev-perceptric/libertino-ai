import type { ApplePlanRequest, AppleReceiptAnswer, ConnectRequest, Creation, CreationList, CreditAmount, CreditHistory, MakeAnswer, MakeBody, MakeRequest, ModelList, QuoteAnswer, SocialInfo, SocialPostAnswer, SocialPostChange, SocialPostRequest, SocialPlanId, SocialPlanRequest, SocialPlanResponse, SocialPosts, StudioInfo } from '@libertino/contracts';

// Talks to the gateway's studio routes. The gateway answers problems in plain words, so those are shown as they are.

const GATEWAY = process.env.EXPO_PUBLIC_GATEWAY_URL ?? 'https://api.libertino.chat';
const TRY_AGAIN = 'That didn’t go through. Please try again in a minute.';
const NO_CONNECTION = 'We couldn’t reach Libertino. Please check your connection and try again.';

const ask = async <T>(path: string, token: string, init: RequestInit = {}): Promise<T> => {
  const res = await fetch(`${GATEWAY}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } }).catch(() => {
    throw new Error(NO_CONNECTION);
  });
  const body = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? TRY_AGAIN);
  return body as T;
};
const post = <T>(path: string, token: string, data: unknown) =>
  ask<T>(path, token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
const after = (before?: string) => (before ? `?before=${encodeURIComponent(before)}` : '');

export const getStudio = (t: string) => ask<StudioInfo>('/v1/studio', t);
export const getModels = (t: string) => ask<ModelList>('/v1/studio/models', t);
export const getQuote = (t: string, request: MakeRequest) => post<QuoteAnswer>('/v1/studio/quote', t, request);
export const make = (t: string, request: MakeBody) => post<MakeAnswer>('/v1/studio/creations', t, request);
export const getCreations = (t: string, before?: string) => ask<CreationList>(`/v1/studio/creations${after(before)}`, t);
export const removeCreation = (t: string, id: string) => ask<unknown>(`/v1/studio/creations/${id}`, t, { method: 'DELETE' });
export const getHistory = (t: string, before?: string) => ask<CreditHistory>(`/v1/studio/credits${after(before)}`, t);
export const buyCredits = (t: string, dollars: CreditAmount) => post<{ url: string }>('/v1/studio/credits', t, { dollars, way: 'card' });
// A purchase in the App Store: its id first, then Apple's signed receipt.
export const startApplePurchase = (t: string, dollars: CreditAmount) => post<{ id: string }>('/v1/studio/credits', t, { dollars, way: 'apple' });
export const sendAppleReceipt = (t: string, transaction: string) => post<AppleReceiptAnswer>('/v1/studio/credits/apple', t, { transaction });
export const startApplePlan = (t: string, plan: SocialPlanId) => post<{ id: string }>('/v1/social/plan/apple', t, { plan } satisfies ApplePlanRequest);
export const buyPlanByCard = (t: string, plan: SocialPlanId) => post<SocialPlanResponse>('/v1/social/plan', t, { plan, extra: 0 } satisfies SocialPlanRequest);
export const getSocial = (t: string) => ask<SocialInfo>('/v1/social', t);
export const getPosts = (t: string, from: Date, to: Date) => ask<SocialPosts>(`/v1/social/posts?from=${from.toISOString()}&to=${to.toISOString()}`, t);
// The network's own sign-in page.
export const connectAccount = (t: string, request: ConnectRequest) => post<{ url: string }>('/v1/social/connect', t, request);
export const disconnectAccount = (t: string, id: string) => ask<unknown>(`/v1/social/accounts/${encodeURIComponent(id)}`, t, { method: 'DELETE' });
export const sendPost = (t: string, request: SocialPostRequest) => post<SocialPostAnswer>('/v1/social/posts', t, request);
export const changePost = (t: string, id: string, change: SocialPostChange) =>
  ask<unknown>(`/v1/social/posts/${encodeURIComponent(id)}`, t, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
export const cancelPost = (t: string, id: string) => ask<unknown>(`/v1/social/posts/${encodeURIComponent(id)}`, t, { method: 'DELETE' });
export const deleteAccount = (t: string) => ask<unknown>('/v1/account', t, { method: 'DELETE' });
export const upload = async (t: string, uri: string) => ask<Creation>('/v1/studio/upload', t, { method: 'POST', body: await (await fetch(uri)).blob() });
