import type { ConnectRequest, RedirectResponse, SocialInfo, SocialPlanRequest, SocialPlanResponse, SocialPosts } from '@libertino/contracts';
import { PAYMENT_FAILED } from './billingClient';
import { call, problemOf, read } from './studioClient';

// Talks to the gateway's social routes: the plan, the connected accounts and the posts that are waiting.

export const PLAN_FAILED = 'That didn’t go through. Please check your card under “Billing”, or try again in a minute.';
export const SOCIAL_FAILED = 'That didn’t work just now. Please try again in a minute.';

const post = (path: string, body: unknown, token: string) =>
  call(path, token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const getSocial = (token: string) => read<SocialInfo>('/v1/social', token);

export const getPosts = (from: Date, to: Date, token: string) => read<SocialPosts>(`/v1/social/posts?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })}`, token);

// The payment page for a new plan. Null when it changed the plan someone already has.
export const choosePlan = async (request: SocialPlanRequest, changing: boolean, token: string): Promise<string | null> => {
  const res = await post('/v1/social/plan', request, token);
  const body = res?.ok ? ((await res.json().catch(() => null)) as SocialPlanResponse | null) : null;
  if (!body) throw new Error(changing ? PLAN_FAILED : PAYMENT_FAILED);
  return body.url;
};

// The network's own sign-in page.
export const connectAccount = async (request: ConnectRequest, token: string): Promise<string> => {
  const res = await post('/v1/social/connect', request, token);
  if (!res?.ok) throw new Error((await problemOf(res, SOCIAL_FAILED))!);
  return ((await res.json()) as RedirectResponse).url;
};

const remove = async (path: string, token: string): Promise<void> => {
  const problem = await problemOf(await call(path, token, { method: 'DELETE' }), SOCIAL_FAILED);
  if (problem) throw new Error(problem);
};
export const disconnectAccount = (id: string, token: string) => remove(`/v1/social/accounts/${encodeURIComponent(id)}`, token);
export const cancelPost = (id: string, token: string) => remove(`/v1/social/posts/${encodeURIComponent(id)}`, token);
