import {
  accountsIn, NETWORKS, postsIn, SOCIAL_PLANS, type ConnectRequest, type Creation, type Network, type SocialAccount, type SocialInfo, type SocialPost, type SocialPostChange, type SocialPosts,
} from '@libertino/contracts';
import type { Logger } from '../logger.js';
import { OrderProblem } from '../studio/studio.js';
import { PosterError, type Numbers, type Poster } from './poster.js';
import type { PostRow, SocialPlanRow, SocialStore } from './store.js';

// Posts finished creations to the person's own social pages, now or later. Captions pass through to Post for Me and are
// never kept or logged here.

export type PostOrder = {
  // Given by our own app, so a second try after a lost connection doesn't post twice.
  id?: string;
  caption: string;
  accounts: string[];
  creations?: string[];
  // A time with its time zone. Now when left out.
  at?: string;
  title?: string;
  placement?: 'timeline' | 'reels' | 'stories';
  // Another caption for one network, such as a shorter one for X.
  captions?: Partial<Record<Network, string>>;
};

export type SocialDeps = {
  poster: Poster;
  store: SocialStore;
  // Finds one of the person's creations, and checks words against the rules.
  creation: (userId: string, id: string) => Promise<Creation | null>;
  check: (words: string) => Promise<void>;
  appUrl: string;
  card: boolean;
  logger: Logger;
  now: () => Date;
};

export type Social = {
  // Where people choose a plan and connect accounts.
  page: string;
  info(userId: string): Promise<SocialInfo>;
  connect(userId: string, request: ConnectRequest): Promise<string>;
  disconnect(userId: string, id: string): Promise<void>;
  accounts(userId: string): Promise<{ plan: SocialPlanRow | null; accounts: SocialAccount[]; used: number }>;
  post(userId: string, order: PostOrder): Promise<{ id: string; at: Date | null; places: SocialAccount[] }>;
  posts(userId: string, limit: number): Promise<SocialPost[]>;
  calendar(userId: string, from: Date, to: Date): Promise<SocialPosts>;
  // New words or another time for a post that is still waiting.
  change(userId: string, id: string, change: SocialPostChange): Promise<void>;
  cancel(userId: string, id: string): Promise<void>;
  numbers(userId: string, accountId: string, limit: number): Promise<Numbers[]>;
  isWaitingFor(userId: string, creationId: string): Promise<boolean>;
  // Cancels every waiting post and signs every account out, for someone deleting their account.
  leave(userId: string): Promise<void>;
  // Stops the waiting posts of plans that ended, and later signs those people's accounts out.
  tidy(): Promise<void>;
};

const HOUR_MS = 60 * 60 * 1000;
// A post this close to its time may already be on its way, so it's left alone.
const TOO_CLOSE_MS = 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_DAYS_AHEAD = 90;
const UPCOMING = 20;
const MOST_IN_CALENDAR = 150;
const MOST_WAITING = 5000;
const SIGN_OUT_DAYS = 30;
const NEEDS_MEDIA: Network[] = ['instagram', 'tiktok', 'youtube', 'pinterest'];
const WITH_TITLE: Network[] = ['youtube', 'pinterest', 'tiktok'];
const PLACED: Network[] = ['instagram', 'facebook'];

const STATUS: Record<string, SocialPost['status']> = { draft: 'scheduled', scheduled: 'scheduled', processing: 'going out', processed: 'finished' };

const TROUBLE = 'We couldn’t reach the social networks just now. Please try again in a minute.';
const namesOf = (accounts: SocialAccount[]): string => [...new Set(accounts.map((a) => NETWORKS[a.network]))].join(' and ');
const monthStart = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

export const createSocial = (deps: SocialDeps): Social => {
  const { poster, store } = deps;
  const page = `${deps.appUrl}/studio/social`;

  // Anything that goes wrong at Post for Me becomes words the person can act on.
  const tried = async <T>(work: () => Promise<T>, refused = TROUBLE): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof PosterError)) throw error;
      deps.logger.error({ msg: 'social', code: `poster_${error.why}` });
      throw new OrderProblem(error.why === 'refused' ? refused : TROUBLE);
    }
  };

  const mine = async (userId: string): Promise<SocialAccount[]> => {
    const ref = await store.ref(userId);
    return ref ? tried(() => poster.accounts(ref)) : [];
  };

  const planOf = async (userId: string): Promise<SocialPlanRow> => {
    const plan = await store.plan(userId);
    if (!plan) throw new OrderProblem(`Posting is part of the ${SOCIAL_PLANS.creator.name} and ${SOCIAL_PLANS.agency.name} plans, and this account doesn’t have one yet.`);
    return plan;
  };

  const owned = async (userId: string, id: string): Promise<SocialAccount> => {
    const account = (await mine(userId)).find((a) => a.id === id);
    if (!account) throw new OrderProblem('That account isn’t connected. list_accounts shows the ones that are.');
    return account;
  };

  const timeOf = (at: string | undefined, media: Creation[]): Date | null => {
    if (at === undefined) return null;
    const time = new Date(at);
    const now = deps.now().getTime();
    if (Number.isNaN(time.getTime()) || time.getTime() <= now) throw new OrderProblem('That time has already passed. Pick a later one, or leave it out to post now.');
    if (time.getTime() > now + MAX_DAYS_AHEAD * DAY_MS) throw new OrderProblem(`Posts can wait up to ${MAX_DAYS_AHEAD} days.`);
    const first = Math.min(...media.map((c) => Date.parse(c.expiresAt)));
    if (time.getTime() > first - HOUR_MS) throw new OrderProblem(`Files are deleted after a while, and one of these is only kept until ${new Date(first).toISOString().slice(0, 10)}. Pick an earlier time.`);
    return time;
  };

  const mediaOf = async (userId: string, ids: string[]): Promise<Creation[]> => {
    const found: Creation[] = [];
    for (const id of ids) {
      const c = await deps.creation(userId, id);
      if (!c) throw new OrderProblem(`There’s no creation with the id ${id}. list_creations shows what’s there.`);
      if (c.status !== 'done' || !c.url) throw new OrderProblem(`Creation ${id} isn’t finished, so it can’t be posted yet.`);
      if (c.kind !== 'image' && c.kind !== 'video') throw new OrderProblem('Social networks take pictures and videos. Put the sound under a picture with edit_video first.');
      found.push(c);
    }
    return found;
  };

  const settingsFor = (network: Network, o: PostOrder, byAi: boolean): Record<string, unknown> => ({
    ...(o.captions?.[network] === undefined ? {} : { caption: o.captions[network] }),
    ...(o.title && WITH_TITLE.includes(network) ? { title: o.title } : {}),
    ...(o.placement && PLACED.includes(network) ? { placement: o.placement } : {}),
    // Both networks ask for AI pictures and videos to be marked.
    ...(byAi && network === 'tiktok' ? { is_ai_generated: true } : {}),
    ...(byAi && network === 'youtube' ? { contains_synthetic_media: true } : {}),
  });

  // Sends a counted post. When no answer comes back, it looks whether the post arrived before anyone tries again.
  const send = async (id: string, post: Parameters<Poster['create']>[0]): Promise<string> => {
    try {
      return await poster.create(post);
    } catch (error) {
      if (!(error instanceof PosterError)) throw error;
      deps.logger.error({ msg: 'social', code: `poster_${error.why}` });
      if (error.why !== 'unknown') {
        await store.release(id);
        throw new OrderProblem(error.why === 'busy' ? TROUBLE : 'The post was turned down before it went out. Check the caption length and that the picture or video suits each network.');
      }
      const arrived = await poster.posts([id]).catch(() => null);
      if (arrived?.[0]) return arrived[0].id;
      if (arrived === null) throw new OrderProblem('We don’t know yet whether that post went out. Look at your posts in a minute before sending it again.');
      await store.release(id);
      throw new OrderProblem(TROUBLE);
    }
  };

  const shown = async (rows: PostRow[]): Promise<SocialPost[]> => {
    if (rows.length === 0) return [];
    const [posts, results] = await tried(async () => {
      const found = await poster.posts(rows.map((r) => r.id));
      return [found, await poster.results(found.filter((p) => p.status === 'processed').map((p) => p.id))] as const;
    });
    return rows.flatMap((row) => {
      const post = posts.find((p) => p.ref === row.id);
      if (!post) return [];
      const places = post.accounts.map((account) => {
        const result = results.find((r) => r.postId === post.id && r.accountId === account.id);
        return { account: account.name, network: account.network, url: result?.url ?? null, problem: result?.problem ?? null };
      });
      return [{ id: row.id, status: STATUS[post.status] ?? 'going out', caption: post.caption, at: row.goesOutAt.toISOString(), places }];
    });
  };

  return {
    page,
    async info(userId) {
      const [plan, used] = await Promise.all([store.plan(userId), store.used(userId, monthStart(deps.now()))]);
      const quiet = <T, F>(work: () => Promise<T>, otherwise: F): Promise<T | F> => work().catch((error: unknown) => {
        if (error instanceof OrderProblem) return otherwise;
        throw error;
      });
      const [accounts, upcoming] = await Promise.all([
        quiet(() => mine(userId), null), quiet(async () => shown(await store.posts(userId, { limit: UPCOMING, waiting: true })), []),
      ]);
      return {
        open: true, card: deps.card, postsUsed: used, accounts, upcoming,
        plan: plan && { id: plan.id, extra: plan.extra, periodEnd: plan.periodEnd.toISOString(), renews: plan.renews, by: plan.by },
      };
    },
    async connect(userId, { network, bluesky }) {
      const plan = await planOf(userId);
      const allowed = accountsIn(plan.id, plan.extra);
      if ((await mine(userId)).length >= allowed) throw new OrderProblem(`Your plan has room for ${allowed} accounts, and they’re all in use. Disconnect one, or change your plan to add more.`);
      if (network === 'bluesky' && !bluesky) throw new OrderProblem('Bluesky needs your handle and an app password.');
      const ref = await store.makeRef(userId);
      return tried(() => poster.connect(ref, network, bluesky), network === 'bluesky' ? 'Bluesky didn’t accept that handle and app password.' : `We couldn’t open ${NETWORKS[network]} just now. Please try again later.`);
    },
    async disconnect(userId, id) {
      const account = await owned(userId, id);
      await tried(() => poster.disconnect(account.id));
    },
    async accounts(userId) {
      const [plan, accounts, used] = await Promise.all([store.plan(userId), mine(userId), store.used(userId, monthStart(deps.now()))]);
      return { plan, accounts, used };
    },
    async post(userId, order) {
      const plan = await planOf(userId);
      const connected = await mine(userId);
      const allowed = accountsIn(plan.id, plan.extra);
      if (connected.length > allowed) throw new OrderProblem(`${connected.length} accounts are connected and the plan has room for ${allowed}. Disconnect some in your Libertino account, and posting works again.`);
      const places = [...new Set(order.accounts)].map((id) => {
        const account = connected.find((a) => a.id === id);
        if (!account) throw new OrderProblem(`There’s no connected account with the id ${id}. list_accounts shows them.`);
        return account;
      });
      if (places.length === 0) throw new OrderProblem('Say which accounts to post to.');
      const media = await mediaOf(userId, order.creations ?? []);
      const bare = media.length === 0 ? places.filter((p) => NEEDS_MEDIA.includes(p.network)) : [];
      if (bare.length > 0) throw new OrderProblem(`${namesOf(bare)} posts need a picture or a video.`);
      if (places.some((p) => p.network === 'youtube') && !media.some((c) => c.kind === 'video')) throw new OrderProblem('YouTube posts need a video.');
      if (media.length === 0 && !order.caption.trim()) throw new OrderProblem('A post needs words, a picture or a video.');
      const at = timeOf(order.at, media);
      const words = [order.title, order.caption, ...Object.values(order.captions ?? {})].filter(Boolean).join('\n');
      if (words) await deps.check(words);

      const limit = postsIn(plan.id, plan.extra);
      const counted = await store.reserve(userId, { id: order.id, accounts: places.length, creations: media.map((c) => c.id), goesOutAt: at ?? deps.now() }, limit, monthStart(deps.now()));
      if (!counted.ok) throw new OrderProblem(`That would go over this month’s ${limit} posts, and ${counted.used} are used. A post on three accounts counts as three. The count starts again on the first of the month.`);
      if (counted.again) return { id: counted.id, at, places };
      const byAi = media.some((c) => c.source !== 'upload');
      const networks = Object.fromEntries([...new Set(places.map((p) => p.network))].map((n) => [n, settingsFor(n, order, byAi)]).filter(([, settings]) => Object.keys(settings as object).length > 0));
      const providerId = await send(counted.id, { ref: counted.id, caption: order.caption, accountIds: places.map((p) => p.id), media: media.map((c) => c.url!), at, networks });
      await store.sent(counted.id, providerId);
      return { id: counted.id, at, places };
    },
    async posts(userId, limit) {
      return shown(await store.posts(userId, { limit }));
    },
    async calendar(userId, from, to) {
      const rows = await store.between(userId, from, to, MOST_IN_CALENDAR + 1);
      return { posts: await shown(rows.slice(0, MOST_IN_CALENDAR)), more: rows.length > MOST_IN_CALENDAR };
    },
    async change(userId, id, { caption, at }) {
      await planOf(userId);
      const row = await store.post(userId, id);
      if (!row || row.cancelled) throw new OrderProblem('That post isn’t there anymore.');
      const post = (await tried(() => poster.posts([id])))[0];
      const isWaiting = post?.status === 'scheduled' || post?.status === 'draft';
      if (!post || !isWaiting || row.goesOutAt.getTime() - deps.now().getTime() < TOO_CLOSE_MS) throw new OrderProblem('That post is going out or has already gone out, so it can’t be changed here anymore.');
      const media = await mediaOf(userId, row.creations);
      if (media.length === 0 && !caption.trim()) throw new OrderProblem('A post needs words, a picture or a video.');
      const time = timeOf(at, media);
      if (caption) await deps.check(caption);
      // Words written for one network alone would hide the new ones there.
      const networks = Object.fromEntries(Object.entries(post.networks).map(([network, settings]) => {
        const { caption: _old, ...rest } = settings;
        return [network, caption === post.caption ? settings : rest];
      }).filter(([, settings]) => Object.keys(settings as object).length > 0));
      const arrived = async () => {
        const now = (await poster.posts([id]))[0];
        return now?.caption === caption && now.at !== null && Date.parse(now.at) === time!.getTime();
      };
      await tried(() => poster.update(post.id, { ref: id, caption, accountIds: post.accounts.map((a) => a.id), media: media.map((c) => c.url!), at: time, networks }).catch(async (error: unknown) => {
        // When no answer comes back, the change may still have been made.
        if (error instanceof PosterError && error.why === 'unknown' && (await arrived().catch(() => false))) return;
        throw error;
      }), 'That change was turned down. Check that the words aren’t too long for each network.');
      await store.moved(id, time!);
    },
    async cancel(userId, id) {
      const row = await store.post(userId, id);
      if (!row) throw new OrderProblem(`There’s no post with the id ${id}. list_posts shows them.`);
      if (row.cancelled) return;
      const post = (await tried(() => poster.posts([id])))[0];
      if (post && post.status !== 'scheduled' && post.status !== 'draft') throw new OrderProblem('That post has already gone out. It can only be deleted on the network itself.');
      if (post) await tried(() => poster.cancel(post.id));
      await store.cancelled(id);
    },
    async numbers(userId, accountId, limit) {
      await planOf(userId);
      const account = await owned(userId, accountId);
      return tried(() => poster.numbers(account.id, limit), `${NETWORKS[account.network]} didn’t share its numbers for this account. Connecting it again may help.`);
    },
    isWaitingFor: (userId, creationId) => store.isWaitingFor(userId, creationId),
    async leave(userId) {
      for (const row of await store.posts(userId, { limit: MOST_WAITING, waiting: true })) {
        const post = (await tried(() => poster.posts([row.id])))[0];
        if (post?.status === 'scheduled') await tried(() => poster.cancel(post.id));
        await store.cancelled(row.id);
      }
      const ref = await store.ref(userId);
      if (ref) for (const account of await tried(() => poster.accounts(ref))) await tried(() => poster.disconnect(account.id));
    },
    async tidy() {
      const each = async <T>(list: T[], work: (item: T) => Promise<void>) => {
        for (const item of list) await work(item).catch(() => deps.logger.error({ msg: 'social', code: 'tidy_failed' }));
      };
      await each(await store.unpaid(), async (row) => {
        const post = (await poster.posts([row.id]))[0];
        if (post?.status === 'scheduled') await poster.cancel(post.id);
        await store.cancelled(row.id);
      });
      await each(await store.gone(SIGN_OUT_DAYS), async ({ userId, ref }) => {
        for (const account of await poster.accounts(ref)) await poster.disconnect(account.id);
        await store.forget(userId);
      });
    },
  };
};
