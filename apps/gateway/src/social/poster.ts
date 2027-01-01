import { NETWORK_IDS, type Network, type SocialAccount } from '@libertino/contracts';

// Post for Me sends the posts and holds the sign-ins to each network. Its answers carry those sign-ins too, so only the
// few fields named here are ever read out of them. It knows a person by a random reference and nothing else.

const API = 'https://api.postforme.dev/v1';
const TIMEOUT_MS = 30_000;
// Post for Me allows five requests a second for everyone here together, so they leave one at a time with a gap between.
const GAP_MS = 250;
const BUSY = 429;
const BUSY_TRIES = 4;
const MAX_WAIT_S = 5;
const PAGE = 100;
// Forty posts on thirty accounts each make twelve pages of results.
const MAX_PAGES = 12;
// Ids travel in the address, which can only be so long.
const IDS_AT_ONCE = 40;
const MAX_PROBLEM = 300;
// How deep to look for numbers in a network's own report.
const METRIC_DEPTH = 3;

export type PosterPost = { id: string; ref: string; status: 'draft' | 'scheduled' | 'processing' | 'processed'; caption: string; accounts: SocialAccount[]; at: string | null; networks: Outgoing['networks'] };
export type PostResult = { postId: string; accountId: string; ok: boolean; url: string | null; problem: string | null };
export type Outgoing = {
  ref: string; caption: string; accountIds: string[]; media: string[]; at: Date | null;
  // What differs for one network.
  networks: Partial<Record<Network, Record<string, unknown>>>;
};
export type Numbers = { caption: string; url: string; at: string | null; metrics: Record<string, number> };

export type Poster = {
  accounts(ref: string): Promise<SocialAccount[]>;
  // The network's own sign-in page.
  connect(ref: string, network: Network, bluesky?: { handle: string; appPassword: string }): Promise<string>;
  disconnect(id: string): Promise<void>;
  create(post: Outgoing): Promise<string>;
  // Posts by the references given when they were made.
  posts(refs: string[]): Promise<PosterPost[]>;
  // Replaces everything about a waiting post.
  update(id: string, post: Outgoing): Promise<void>;
  cancel(id: string): Promise<void>;
  results(postIds: string[]): Promise<PostResult[]>;
  numbers(accountId: string, limit: number): Promise<Numbers[]>;
};

// "refused" means Post for Me looked at the request and said no, and "busy" that it never got to it. Nothing was sent in
// either case. After "unknown" it may have been.
export class PosterError extends Error {
  constructor(public readonly why: 'refused' | 'busy' | 'unknown') {
    super('post for me failed');
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Post for Me's answers are read field by field. */

const wordsOf = (error: unknown): string | null => {
  if (error === null || error === undefined) return null;
  const words = typeof error === 'string' ? error : String((error as any).message ?? (error as any).error ?? 'The network turned it down.');
  return words.slice(0, MAX_PROBLEM);
};

const numbersIn = (value: unknown, name: string, depth: number, into: Record<string, number>): void => {
  if (typeof value === 'number') into[name] = value;
  else if (value && typeof value === 'object' && !Array.isArray(value) && depth > 0) {
    for (const [key, inner] of Object.entries(value)) numbersIn(inner, name ? `${name}.${key}` : key, depth - 1, into);
  }
};

const toAccount = (a: any): SocialAccount => ({ id: String(a.id), network: (a.platform === 'tiktok_business' ? 'tiktok' : a.platform) as Network, name: String(a.username ?? '') });

// Settings come back with every choice listed, most of them empty. Only the ones that were made are kept.
const settingsIn = (all: any): Outgoing['networks'] => Object.fromEntries(Object.entries(all ?? {}).flatMap(([network, settings]) => {
  const made = Object.entries(settings ?? {}).filter(([, value]) => value !== null);
  return made.length > 0 ? [[network, Object.fromEntries(made)]] : [];
}));

const toBody = (post: Outgoing) => ({
  external_id: post.ref, caption: post.caption, social_accounts: post.accountIds, scheduled_at: post.at?.toISOString() ?? null,
  media: post.media.map((url) => ({ url })), platform_configurations: post.networks,
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const createPoster = (apiKey: string, fetchImpl: typeof fetch = fetch, gapMs = GAP_MS): Poster => {
  let free = 0;
  const turn = async (): Promise<void> => {
    const now = Date.now(), at = Math.max(now, free);
    free = at + gapMs;
    if (at > now) await pause(at - now);
  };

  const call = async (method: string, path: string, body?: unknown, tries = BUSY_TRIES): Promise<any> => {
    await turn();
    let response: Response;
    try {
      response = await fetchImpl(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new PosterError('unknown');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === BUSY) {
        if (tries <= 1) throw new PosterError('busy');
        await pause(Math.min(Number(response.headers.get('retry-after') ?? 1) || 0, MAX_WAIT_S) * 1000);
        return call(method, path, body, tries - 1);
      }
      throw new PosterError(response.status >= 400 && response.status < 500 && response.status !== 408 ? 'refused' : 'unknown');
    }
    return response.json().catch(() => { throw new PosterError('unknown'); });
  };

  const all = async (path: string, filters: [string, string][]): Promise<any[]> => {
    const found: any[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams([...filters, ['limit', String(PAGE)], ['offset', String(page * PAGE)]]);
      const data = (await call('GET', `${path}?${query}`))?.data ?? [];
      found.push(...data);
      if (data.length < PAGE) break;
    }
    return found;
  };

  const allOf = async (path: string, filter: string, ids: string[]): Promise<any[]> => {
    const found: any[] = [];
    for (let i = 0; i < ids.length; i += IDS_AT_ONCE) found.push(...(await all(path, ids.slice(i, i + IDS_AT_ONCE).map((id) => [filter, id]))));
    return found;
  };

  return {
    accounts: async (ref) => (await all('/social-accounts', [['external_id', ref], ['status', 'connected']]))
      // Checked again here, so a filter that changes over there can never show someone else's account.
      .filter((a) => a.external_id === ref && a.status === 'connected')
      .map(toAccount)
      .filter((a) => NETWORK_IDS.includes(a.network)),
    connect: async (ref, network, bluesky) => {
      // These match what is switched on in the Post for Me dashboard: Instagram (not through Facebook) and X OAuth 2.0.
      // With Post for Me's own apps, LinkedIn is always "organization", for personal pages too.
      const data = network === 'instagram' ? { instagram: { connection_type: 'instagram' } }
        : network === 'x' ? { x: { connection_type: 'oauth2' } }
          : network === 'linkedin' ? { linkedin: { connection_type: 'organization' } }
            : network === 'bluesky' && bluesky ? { bluesky: { handle: bluesky.handle, app_password: bluesky.appPassword } } : undefined;
      const url = (await call('POST', '/social-accounts/auth-url', { platform: network, external_id: ref, permissions: ['posts', 'feeds'], platform_data: data }))?.url;
      if (typeof url !== 'string' || !url.startsWith('https://')) throw new PosterError('unknown');
      return url;
    },
    disconnect: async (id) => { await call('POST', `/social-accounts/${encodeURIComponent(id)}/disconnect`); },
    create: async (post) => String((await call('POST', '/social-posts', toBody(post))).id),
    update: async (id, post) => { await call('PUT', `/social-posts/${encodeURIComponent(id)}`, toBody(post)); },
    posts: async (refs) => (await allOf('/social-posts', 'external_id', refs))
      .filter((p) => refs.includes(p.external_id))
      .map((p) => ({ id: String(p.id), ref: p.external_id, status: p.status, caption: String(p.caption ?? ''), accounts: (p.social_accounts ?? []).map(toAccount), at: p.scheduled_at ?? null, networks: settingsIn(p.platform_configurations) })),
    cancel: async (id) => { await call('DELETE', `/social-posts/${encodeURIComponent(id)}`); },
    results: async (postIds) => (await allOf('/social-post-results', 'post_id', postIds))
      .filter((r) => postIds.includes(r.post_id))
      .map((r) => ({ postId: r.post_id, accountId: String(r.social_account_id), ok: r.success === true, url: r.platform_data?.url ?? null, problem: r.success ? null : wordsOf(r.error) ?? 'The network turned it down.' })),
    numbers: async (accountId, limit) => ((await call('GET', `/social-account-feeds/${encodeURIComponent(accountId)}?${new URLSearchParams({ expand: 'metrics', limit: String(limit) })}`))?.data ?? [])
      .map((p: any) => {
        const metrics: Record<string, number> = {};
        numbersIn(p.metrics, '', METRIC_DEPTH, metrics);
        return { caption: String(p.caption ?? ''), url: String(p.platform_url ?? ''), at: p.posted_at ?? null, metrics };
      }),
  };
};
