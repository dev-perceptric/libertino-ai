import type { Network } from '@libertino/contracts';

// A stand-in for Post for Me that keeps accounts and posts in memory. Nothing is ever posted.

const API = 'https://api.postforme.dev/v1';

/* eslint-disable @typescript-eslint/no-explicit-any -- plays loosely typed answers. */

export const fakePostForMe = () => {
  const accounts: any[] = [];
  const posts: any[] = [];
  const results: any[] = [];
  const sent: { method: string; path: string; query: URLSearchParams; body: any }[] = [];
  // `createStatus` is what a new post answers. `arrives` makes a failed one land all the same.
  // `updateStatus` is the same for a change, and `lands` makes a failed change happen all the same.
  const state = { updateStatus: 200, lands: false, createStatus: 200, arrives: false, down: false, busy: 0 };
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const listed = (all: any[]) => json({ data: all, meta: { total: all.length, offset: 0, limit: 100, next: null } });

  const add = (ref: string, platform: Network | 'tiktok_business', username: string) => {
    const account = { id: `spc_${accounts.length + 1}`, platform, username, external_id: ref, status: 'connected', access_token: 'SECRET-TOKEN', refresh_token: 'SECRET-TOKEN', user_id: 'u', metadata: null };
    accounts.push(account);
    return account.id;
  };

  const answer = (method: string, path: string, query: URLSearchParams, body: any): Response => {
    const [, kind, id, action] = path.split('/');
    if (state.down) return json({}, 503);
    if (kind === 'social-accounts' && action === 'disconnect') { accounts.find((a) => a.id === id).status = 'disconnected'; return json({}); }
    if (kind === 'social-accounts' && id === 'auth-url') return body.platform_data?.bluesky?.app_password === 'wrong' ? json({}, 400) : json({ url: `https://sign-in.example/${body.platform}`, platform: body.platform });
    // Hands back every account, whoever it belongs to, to show that ours are picked out here as well.
    if (kind === 'social-accounts') return listed(accounts);
    if (kind === 'social-posts' && method === 'POST') {
      const post = { ...body, id: `sp_${posts.length + 1}`, status: body.scheduled_at ? 'scheduled' : 'processed', social_accounts: accounts.filter((a) => body.social_accounts.includes(a.id)) };
      if (state.createStatus === 200 || state.arrives) posts.push(post);
      return json(state.createStatus === 200 ? post : { message: 'no' }, state.createStatus);
    }
    if (kind === 'social-posts' && method === 'PUT') {
      if (state.updateStatus === 200 || state.lands) Object.assign(posts.find((p) => p.id === id), body, { social_accounts: accounts.filter((a) => body.social_accounts.includes(a.id)) });
      return json({}, state.updateStatus);
    }
    if (kind === 'social-posts' && method === 'DELETE') { posts.splice(posts.findIndex((p) => p.id === id), 1); return json({ success: true }); }
    if (kind === 'social-posts') return listed(posts.filter((p) => query.getAll('external_id').includes(p.external_id)));
    if (kind === 'social-post-results') return listed(results.filter((r) => query.getAll('post_id').includes(r.post_id)));
    if (kind === 'social-account-feeds') return json({ data: [{ caption: 'Hello', platform_url: 'https://x.com/1', posted_at: '2026-12-20T00:00:00Z', metrics: { likes: 4, public_metrics: { views: 90 }, audience: [{ n: 1 }] } }] });
    return json({}, 404);
  };

  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (!String(url).startsWith(API)) throw new Error('not Post for Me');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const call = { method: init.method ?? 'GET', path: url.pathname.slice('/v1'.length), query: url.searchParams, body };
    // Too many at once: the next few get "slow down" before anything is looked at.
    if (state.busy > 0) { state.busy--; return Response.json({}, { status: 429, headers: { 'retry-after': '0' } }); }
    sent.push(call);
    return answer(call.method, call.path, call.query, body);
  }) as typeof fetch;

  return { fetch: fetchImpl, add, accounts, posts, results, sent, state };
};
