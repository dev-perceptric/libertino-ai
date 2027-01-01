import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Creation, SocialInfo } from '@libertino/contracts';
import { fakeSafety, makeTestApp, TEST_TOKEN, TEST_USER_ID as USER } from '../../test/fakes.js';
import { setupTestDb } from '../../test/pg.js';
import { fakePostForMe } from '../../test/postforme.js';
import { createStores } from '../db.js';
import { loadConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { createStudioStore } from '../studio/store.js';
import { OrderProblem, type Studio } from '../studio/studio.js';
import { createPoster } from './poster.js';
import { createSocial, type Social } from './social.js';
import { createSocialStore, type SocialStore } from './store.js';

const NOW = new Date();
const DAY = 86_400_000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
const config = loadConfig({
  DATABASE_URL: 'postgres://unused', REDIS_URL: 'redis://unused', CLERK_ISSUER: 'https://clerk.test', DEEPINFRA_API_KEY: 'x', OPENROUTER_API_KEY: 'x', POST_FOR_ME_API_KEY: 'x',
  PUBLIC_API_URL: 'https://api.test', APP_URL: 'https://app.test', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'whsec',
});

let db: Awaited<ReturnType<typeof setupTestDb>>;
let stores: ReturnType<typeof createStores>;
let store: SocialStore;
let pfm: ReturnType<typeof fakePostForMe>;
let social: Social;
let logged: string;
let creations: Record<string, Creation>;

const creation = (id: string, more: Partial<Creation> = {}): Creation => ({
  id, kind: 'image', source: 'model', model: 'm', status: 'done', credits: 1, refunded: false, url: `https://api.test/files/${id}.png`, mime: 'image/png', seconds: null, width: 1, height: 1,
  problem: null, createdAt: NOW.toISOString(), expiresAt: later(30).toISOString(), ...more,
});
const PICTURE = '00000000-0000-4000-8000-000000000001';
const VIDEO = '00000000-0000-4000-8000-000000000002';
const SONG = '00000000-0000-4000-8000-000000000003';
const MINE = '00000000-0000-4000-8000-000000000004';

beforeAll(async () => { db = await setupTestDb(); stores = createStores(db.url); store = createSocialStore(db.sql); });
afterAll(async () => { await stores.close(); await db.teardown(); });
beforeEach(async () => {
  await db.sql`truncate subscriptions, social_people, social_posts, checkouts, stripe_customers`;
  pfm = fakePostForMe();
  logged = '';
  creations = { [PICTURE]: creation(PICTURE), [VIDEO]: creation(VIDEO, { kind: 'video' }), [SONG]: creation(SONG, { kind: 'song' }), [MINE]: creation(MINE, { source: 'upload' }) };
  social = createSocial({
    poster: createPoster('pfm-key', pfm.fetch, 0), store, creation: async (_user, id) => creations[id] ?? null, appUrl: 'https://app.test', card: true, now: () => new Date(),
    check: async (words) => { if (words.includes('forbidden')) throw new OrderProblem('against the rules'); },
    logger: createLogger(new Writable({ write: (chunk, _e, done) => { logged += String(chunk); done(); } })),
  });
});

const subscribe = (product: 'pro' | 'creator' | 'agency', extraAccounts = 0, periodEnd = later(20), userId = USER, status = 'active') =>
  stores.billing.saveSubscription({ provider: 'stripe', externalId: `sub_${userId}_${product}`, userId, status, periodEnd, cancelAtPeriodEnd: false, eventAt: new Date(), product, extraAccounts });
const join = async (network: Parameters<typeof pfm.add>[1], name = 'cafe', userId = USER) => pfm.add(await store.makeRef(userId), network, name);
const created = () => pfm.sent.filter((s) => s.method === 'POST' && s.path === '/social-posts');

describe('plans', () => {
  it('a social plan is not Pro, and Pro is not a social plan', async () => {
    await subscribe('creator');
    expect(await stores.plans.getPlan(USER)).toBe('free');
    expect(await stores.billing.status(USER)).toEqual({ plan: 'free' });
    expect(await store.plan(USER)).toMatchObject({ id: 'creator', extra: 0, renews: true });
    await subscribe('pro', 0, later(20), 'other');
    expect(await stores.plans.getPlan('other')).toBe('pro');
    expect(await store.plan('other')).toBeNull();
  });
  it('ends with its period or when it is cancelled', async () => {
    await subscribe('agency', 0, later(-1));
    expect(await store.plan(USER)).toBeNull();
    await subscribe('agency', 0, later(5), USER, 'canceled');
    expect(await store.plan(USER)).toBeNull();
  });
  it('opens the editor too, like a first top-up does', async () => {
    const credits = createStudioStore(db.sql);
    expect(await credits.hasPaid(USER)).toBe(false);
    await subscribe('creator');
    expect(await credits.hasPaid(USER)).toBe(true);
  });
});

describe('accounts', () => {
  it('need a plan, and Post for Me is told only a random reference', async () => {
    await expect(social.connect(USER, { network: 'instagram' })).rejects.toThrow('Creator and Agency plans');
    await subscribe('creator');
    expect(await social.connect(USER, { network: 'instagram' })).toBe('https://sign-in.example/instagram');
    const { body } = pfm.sent.at(-1)!;
    expect(body).toEqual({ platform: 'instagram', external_id: await store.ref(USER), permissions: ['posts', 'feeds'], platform_data: { instagram: { connection_type: 'instagram' } } });
    expect(JSON.stringify(pfm.sent)).not.toContain(USER);
    // Each of these has more than one kind of sign-in at Post for Me, and only one is switched on there.
    await social.connect(USER, { network: 'x' });
    expect(pfm.sent.at(-1)!.body.platform_data).toEqual({ x: { connection_type: 'oauth2' } });
    await social.connect(USER, { network: 'tiktok' });
    expect(pfm.sent.at(-1)!.body.platform).toBe('tiktok');
  });
  it('of other people never show, even if Post for Me sends them', async () => {
    await subscribe('creator');
    const mine = await join('x');
    const theirs = await join('x', 'someone', 'other');
    const info = await social.info(USER);
    expect(info.accounts).toEqual([{ id: mine, network: 'x', name: 'cafe' }]);
    expect(JSON.stringify(info)).not.toContain('SECRET-TOKEN');
    await expect(social.post(USER, { caption: 'Hi', accounts: [theirs] })).rejects.toThrow('no connected account');
    await expect(social.disconnect(USER, theirs)).rejects.toThrow('isn’t connected');
    await expect(social.numbers(USER, theirs, 5)).rejects.toThrow('isn’t connected');
  });
  it('stop at what the plan has room for', async () => {
    await subscribe('creator');
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(await join('facebook', `page ${i}`));
    await expect(social.connect(USER, { network: 'x' })).rejects.toThrow('room for 5 accounts');
    // One sign-in to Facebook can bring several pages at once.
    await join('facebook', 'one more');
    await expect(social.post(USER, { caption: 'Hi', accounts: [ids[0]] })).rejects.toThrow('6 accounts are connected');
    await subscribe('agency', 2);
    expect((await social.post(USER, { caption: 'Hi', accounts: [ids[0]] })).places).toHaveLength(1);
  });
  it('on Bluesky need a handle and an app password that works', async () => {
    await subscribe('creator');
    await expect(social.connect(USER, { network: 'bluesky' })).rejects.toThrow('app password');
    await expect(social.connect(USER, { network: 'bluesky', bluesky: { handle: 'a.bsky.social', appPassword: 'wrong' } })).rejects.toThrow('didn’t accept');
  });
});

describe('posting', () => {
  beforeEach(() => subscribe('creator'));

  it('sends a picture everywhere at once, marked as made with AI where that is asked for', async () => {
    const [tiktok, x] = [await join('tiktok'), await join('x')];
    const { id } = await social.post(USER, { caption: 'Our new cake', accounts: [tiktok, x], creations: [PICTURE], title: 'Cake', captions: { x: 'Cake!' } });
    expect(created()[0].body).toEqual({
      external_id: id, caption: 'Our new cake', social_accounts: [tiktok, x], scheduled_at: null, media: [{ url: creations[PICTURE].url }],
      platform_configurations: { tiktok: { title: 'Cake', is_ai_generated: true }, x: { caption: 'Cake!' } },
    });
    // The person's own photo isn't marked.
    await social.post(USER, { caption: 'Hi', accounts: [tiktok], creations: [MINE] });
    expect(created()[1].body.platform_configurations).toEqual({});
    expect(await store.used(USER, later(-1))).toBe(3);
    expect(logged).not.toContain('cake');
  });
  it('says what a network can’t take before anything is sent', async () => {
    const [instagram, youtube] = [await join('instagram'), await join('youtube')];
    await expect(social.post(USER, { caption: 'Hi', accounts: [instagram] })).rejects.toThrow('Instagram posts need a picture');
    await expect(social.post(USER, { caption: 'Hi', accounts: [youtube], creations: [PICTURE] })).rejects.toThrow('YouTube posts need a video');
    await expect(social.post(USER, { caption: 'Hi', accounts: [instagram], creations: [SONG] })).rejects.toThrow('edit_video');
    await expect(social.post(USER, { caption: 'forbidden', accounts: [instagram], creations: [PICTURE] })).rejects.toThrow('against the rules');
    expect(created()).toHaveLength(0);
    expect(await store.used(USER, later(-1))).toBe(0);
  });
  it('can wait for its time, but not past the day its files are deleted', async () => {
    const x = await join('x');
    const order = { caption: 'Soon', accounts: [x], creations: [PICTURE] };
    await expect(social.post(USER, { ...order, at: later(-1).toISOString() })).rejects.toThrow('already passed');
    await expect(social.post(USER, { ...order, at: later(31).toISOString() })).rejects.toThrow('only kept until');
    const { id } = await social.post(USER, { ...order, at: later(2).toISOString() });
    expect(await social.isWaitingFor(USER, PICTURE)).toBe(true);
    expect((await social.info(USER)).upcoming).toEqual([{ id, status: 'scheduled', caption: 'Soon', at: later(2).toISOString(), places: [{ account: 'cafe', network: 'x', url: null, problem: null }] }]);
    await expect(social.cancel('other', id)).rejects.toThrow('no post with the id');
    await social.cancel(USER, id);
    expect(pfm.posts).toEqual([]);
    expect(await social.isWaitingFor(USER, PICTURE)).toBe(false);
    expect(await store.used(USER, later(-1))).toBe(0);
  });
  it('can change its words and its time while it waits', async () => {
    const at = later(2).toISOString();
    const { id } = await social.post(USER, { caption: 'Soon', accounts: [await join('x'), await join('youtube')], creations: [VIDEO], title: 'Cake', captions: { x: 'Short' }, at });
    await social.change(USER, id, { caption: 'Soon', at: later(3).toISOString() });
    expect(pfm.posts[0].platform_configurations).toEqual({ x: { caption: 'Short' }, youtube: { title: 'Cake', contains_synthetic_media: true } });
    await social.change(USER, id, { caption: 'Sooner', at: later(4).toISOString() });
    // The short words for X go, so the new ones show everywhere, and nothing else is lost.
    expect(pfm.posts).toMatchObject([{ caption: 'Sooner', scheduled_at: later(4).toISOString(), media: [{ url: creations[VIDEO].url }], platform_configurations: { youtube: { title: 'Cake', contains_synthetic_media: true } } }]);
    expect(pfm.posts[0].platform_configurations.x).toBeUndefined();
    expect((await social.info(USER)).upcoming).toMatchObject([{ id, caption: 'Sooner', at: later(4).toISOString(), places: [{ network: 'x' }, { network: 'youtube' }] }]);
    expect(await store.used(USER, later(-1))).toBe(2);
    expect(JSON.stringify(pfm.sent.at(-2)?.body ?? {}) + logged).not.toContain('SECRET-TOKEN');
  });
  it('keeps the old words and time when a change can’t be made', async () => {
    const at = later(2).toISOString();
    const { id } = await social.post(USER, { caption: 'Soon', accounts: [await join('x')], creations: [PICTURE], at });
    const change = (caption: string, time = at, user = USER) => social.change(user, id, { caption, at: time });
    await expect(change('Mine now', at, 'other')).rejects.toThrow('Creator and Agency');
    await subscribe('creator', 0, later(20), 'other');
    await expect(change('Mine now', at, 'other')).rejects.toThrow('isn’t there');
    await expect(change('forbidden')).rejects.toThrow('against the rules');
    await expect(change('Late', later(-1).toISOString())).rejects.toThrow('already passed');
    await expect(change('Far', later(31).toISOString())).rejects.toThrow('only kept until');
    pfm.state.updateStatus = 400;
    await expect(change('Too long')).rejects.toThrow('turned down');
    pfm.state.updateStatus = 503;
    await expect(change('Lost')).rejects.toThrow('couldn’t reach');
    expect((await social.info(USER)).upcoming).toMatchObject([{ caption: 'Soon', at }]);
    // No answer came back, but the change was made.
    pfm.state.lands = true;
    await change('Landed', later(3).toISOString());
    expect((await social.info(USER)).upcoming).toMatchObject([{ caption: 'Landed', at: later(3).toISOString() }]);
  });
  it('can’t change once it is out, about to go out, or cancelled', async () => {
    const x = await join('x');
    const out = await social.post(USER, { caption: 'Out', accounts: [x] });
    await expect(social.change(USER, out.id, { caption: 'New', at: later(1).toISOString() })).rejects.toThrow('already gone out');
    const close = await social.post(USER, { caption: 'Close', accounts: [x], at: new Date(Date.now() + 30_000).toISOString() });
    await expect(social.change(USER, close.id, { caption: 'New', at: later(1).toISOString() })).rejects.toThrow('going out');
    const gone = await social.post(USER, { caption: 'Gone', accounts: [x], at: later(1).toISOString() });
    await social.cancel(USER, gone.id);
    await expect(social.change(USER, gone.id, { caption: 'New', at: later(1).toISOString() })).rejects.toThrow('isn’t there');
  });
  it('that is already out can’t be cancelled', async () => {
    const { id } = await social.post(USER, { caption: 'Out', accounts: [await join('x')] });
    await expect(social.cancel(USER, id)).rejects.toThrow('already gone out');
  });
  it('stops at the month’s posts, also for two at the same moment', async () => {
    const x = await join('x');
    await db.sql`insert into social_posts (user_id, accounts, goes_out_at) values (${USER}, 499, now())`;
    const both = await Promise.allSettled([social.post(USER, { caption: 'A', accounts: [x] }), social.post(USER, { caption: 'B', accounts: [x] })]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(created()).toHaveLength(1);
  });
  it('never counts a refused post, and never sends one twice', async () => {
    const x = await join('x');
    const order = { caption: 'Hi', accounts: [x] };
    pfm.state.createStatus = 400;
    await expect(social.post(USER, order)).rejects.toThrow('turned down');
    pfm.state.createStatus = 500;
    await expect(social.post(USER, order)).rejects.toThrow('try again');
    expect(await store.used(USER, later(-1))).toBe(0);
    // The answer got lost, but the post had arrived.
    pfm.state.arrives = true;
    const { id } = await social.post(USER, order);
    expect(pfm.posts.map((p) => p.external_id)).toEqual([id]);
    expect(await store.used(USER, later(-1))).toBe(1);
  });
  it('waits when Post for Me is busy, and says so when it stays busy', async () => {
    const x = await join('x');
    pfm.state.busy = 2;
    await social.post(USER, { caption: 'Hi', accounts: [x] });
    expect(pfm.posts).toHaveLength(1);
    const before = await store.used(USER, later(-1));
    const post = createPoster('k', pfm.fetch, 0);
    pfm.state.busy = 99;
    await expect(post.create({ ref: 'r', caption: '', accountIds: [x], media: [], at: null, networks: {} })).rejects.toMatchObject({ why: 'busy' });
    pfm.state.busy = 0;
    expect(await store.used(USER, later(-1))).toBe(before);
    expect(pfm.posts).toHaveLength(1);
  });
  it('leaves a gap between requests, because everyone here shares one limit', async () => {
    const times: number[] = [];
    const poster = createPoster('k', (async (...a: Parameters<typeof fetch>) => { times.push(Date.now()); return pfm.fetch(...a); }) as typeof fetch, 40);
    await Promise.all([1, 2, 3].map(() => poster.accounts('r')));
    expect(times[2] - times[0]).toBeGreaterThanOrEqual(70);
  });
  it('shows the link, or what the network said', async () => {
    const [x, threads] = [await join('x'), await join('threads')];
    await social.post(USER, { caption: 'Hi', accounts: [x, threads] });
    pfm.results.push({ post_id: 'sp_1', social_account_id: x, success: true, platform_data: { url: 'https://x.com/1' } }, { post_id: 'sp_1', social_account_id: threads, success: false, error: 'Too long' });
    expect((await social.posts(USER, 5))[0]).toMatchObject({ status: 'finished', places: [{ url: 'https://x.com/1' }, { url: null, problem: 'Too long' }] });
  });
});

describe('the calendar', () => {
  beforeEach(() => subscribe('creator'));

  it('shows the posts of the days asked for, and only the person’s own', async () => {
    const x = await join('x');
    const [second, first] = [await social.post(USER, { caption: 'Second', accounts: [x], at: later(6).toISOString() }), await social.post(USER, { caption: 'First', accounts: [x], at: later(5).toISOString() })];
    const stopped = await social.post(USER, { caption: 'Stopped', accounts: [x], at: later(5).toISOString() });
    await social.cancel(USER, stopped.id);
    await social.post(USER, { caption: 'Later', accounts: [x], at: later(40).toISOString() });
    const { posts, more } = await social.calendar(USER, later(1), later(30));
    expect(posts.map((p) => p.id)).toEqual([first.id, second.id]);
    expect(more).toBe(false);
    expect(await social.calendar('other', later(1), later(30))).toEqual({ posts: [], more: false });
  });
  it('asks Post for Me in batches, and says when a month has too many', async () => {
    const x = await join('x');
    await db.sql`insert into social_posts (user_id, accounts, goes_out_at) select ${USER}, 1, ${later(3)} from generate_series(1, 151)`;
    for (const { id } of await db.sql<{ id: string }[]>`select id from social_posts`) {
      pfm.posts.push({ id: `sp_${id}`, external_id: id, status: 'scheduled', caption: '', social_accounts: pfm.accounts.filter((a) => a.id === x) });
    }
    pfm.sent.length = 0;
    const { posts, more } = await social.calendar(USER, later(1), later(5));
    expect([posts.length, more]).toEqual([150, true]);
    expect(pfm.sent.map((s) => s.query.getAll('external_id').length)).toEqual([40, 40, 40, 30]);
  });
});

describe('leaving', () => {
  it('stops waiting posts and signs the accounts out right away, for that person only', async () => {
    await subscribe('creator');
    await social.post(USER, { caption: 'Soon', accounts: [await join('x')], at: later(5).toISOString() });
    await join('x', 'someone', 'other');
    await social.leave(USER);
    expect(pfm.posts).toHaveLength(0);
    expect(pfm.accounts.map((a) => a.status)).toEqual(['disconnected', 'connected']);
    await social.leave(USER);
  });
});

describe('tidying', () => {
  it('stops waiting posts once the plan ends, and signs accounts out a month later', async () => {
    await subscribe('creator');
    await social.post(USER, { caption: 'Soon', accounts: [await join('x')], at: later(5).toISOString() });
    await social.tidy();
    expect(pfm.posts).toHaveLength(1);
    await subscribe('creator', 0, later(-1));
    await social.tidy();
    expect(pfm.posts).toHaveLength(0);
    expect(pfm.accounts[0].status).toBe('connected');
    await subscribe('creator', 0, later(-31));
    await social.tidy();
    expect(pfm.accounts[0].status).toBe('disconnected');
    expect(await store.ref(USER)).toBeNull();
  });
});

describe('the page and Stripe', () => {
  type Call = { path: string; form: Record<string, string> };
  const line = (id: string, product: string, quantity = 1) => ({ id, quantity, current_period_end: later(20).getTime() / 1000, price: { product: `libertino-${product}` } });
  const setup = (answers: Record<string, unknown>) => {
    const calls: Call[] = [];
    const app = makeTestApp({
      config, social, socialPlans: store, billing: stores.billing, now: () => new Date(),
      billingFetch: (async (url: string, init: RequestInit) => {
        const path = String(url).replace('https://api.stripe.com/v1', '');
        calls.push({ path, form: Object.fromEntries(new URLSearchParams(String(init.body ?? ''))) });
        const answer = answers[`${init.method} ${path}`];
        return answer ? Response.json(answer) : Response.json({ error: {} }, { status: 400 });
      }) as typeof fetch,
    });
    const ask = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { ask, calls };
  };

  it('sells Agency with extra accounts, without telling Stripe who bought it', async () => {
    const { ask, calls } = setup({ 'POST /checkout/sessions': { url: 'https://pay.test/1' } });
    expect(await (await ask('POST', '/v1/social/plan', { plan: 'agency', extra: 4 })).json()).toEqual({ url: 'https://pay.test/1' });
    expect(calls.at(-1)!.form).toMatchObject({
      mode: 'subscription', 'line_items[0][price_data][product]': 'libertino-agency', 'line_items[0][price_data][unit_amount]': '5900', 'line_items[0][quantity]': '1',
      'line_items[1][price_data][product]': 'libertino-extra-account', 'line_items[1][price_data][unit_amount]': '300', 'line_items[1][quantity]': '4', success_url: 'https://app.test/studio/social?plan=1',
    });
    expect(JSON.stringify(calls)).not.toContain(USER);
  });
  it('moves from Creator to Agency on the same subscription, and back to no extras', async () => {
    await subscribe('creator');
    const at = `/subscriptions/sub_${USER}_creator`;
    const sub = { id: `sub_${USER}_creator`, customer: 'cus_1', status: 'active' };
    await stores.billing.saveCustomer(USER, 'cus_1');
    const up = setup({ [`GET ${at}`]: { ...sub, items: { data: [line('si_1', 'creator')] } }, [`POST ${at}`]: { ...sub, items: { data: [line('si_1', 'agency'), line('si_2', 'extra-account', 3)] } } });
    expect(await (await up.ask('POST', '/v1/social/plan', { plan: 'agency', extra: 3 })).json()).toEqual({ url: null });
    expect(up.calls.at(-1)!.form).toMatchObject({ 'items[0][id]': 'si_1', 'items[0][price_data][product]': 'libertino-agency', 'items[1][quantity]': '3', proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' });
    expect(await store.plan(USER)).toMatchObject({ id: 'agency', extra: 3 });

    const down = setup({ [`GET ${at}`]: { ...sub, items: { data: [line('si_1', 'agency'), line('si_2', 'extra-account', 3)] } }, [`POST ${at}`]: { ...sub, items: { data: [line('si_1', 'agency')] } } });
    await down.ask('POST', '/v1/social/plan', { plan: 'agency', extra: 0 });
    expect(down.calls.at(-1)!.form).toMatchObject({ 'items[1][id]': 'si_2', 'items[1][deleted]': 'true' });
    expect(await store.plan(USER)).toMatchObject({ id: 'agency', extra: 0 });
  });
  it('changes nothing when the card is turned down, and refuses odd plans', async () => {
    await subscribe('creator');
    const { ask } = setup({ [`GET /subscriptions/sub_${USER}_creator`]: { id: 's', items: { data: [line('si_1', 'creator')] } } });
    expect((await ask('POST', '/v1/social/plan', { plan: 'agency', extra: 0 })).status).toBe(502);
    expect(await store.plan(USER)).toMatchObject({ id: 'creator' });
    expect((await ask('POST', '/v1/social/plan', { plan: 'creator', extra: 2 })).status).toBe(422);
    expect((await ask('POST', '/v1/social/plan', { plan: 'agency', extra: 5000 })).status).toBe(422);
  });
  it('shows the plan and keeps a creation that a waiting post needs', async () => {
    await subscribe('creator');
    const { ask } = setup({});
    await social.post(USER, { caption: 'Soon', accounts: [await join('x')], creations: [PICTURE], at: later(2).toISOString() });
    expect(((await (await ask('GET', '/v1/social')).json()) as SocialInfo)).toMatchObject({ open: true, plan: { id: 'creator', extra: 0, renews: true }, postsUsed: 1, accounts: [{ network: 'x' }] });
    expect((await ask('DELETE', `/v1/studio/creations/${PICTURE}`)).status).toBe(422);
    pfm.state.down = true;
    expect(((await (await ask('GET', '/v1/social')).json()) as SocialInfo).accounts).toBeNull();
  });
  it('posts from the app once, also when the same post is sent again', async () => {
    const { ask } = setup({});
    const order = { id: '00000000-0000-4000-8000-0000000000aa', caption: 'Our new cake', creations: [PICTURE], title: 'Cake', accounts: ['spc_1'] };
    const refused = await ask('POST', '/v1/social/posts', order);
    expect([refused.status, ((await refused.json()) as { message: string }).message]).toEqual([422, expect.stringContaining('Creator and Agency')]);
    await subscribe('creator');
    await join('x');
    for (let i = 0; i < 2; i++) expect(await (await ask('POST', '/v1/social/posts', order)).json()).toEqual({ id: order.id });
    expect(created()).toHaveLength(1);
    expect(await store.used(USER, later(-1))).toBe(1);
    expect((await ask('POST', '/v1/social/posts', { ...order, accounts: [] })).status).toBe(422);
    expect(logged).not.toContain('cake');
  });
  it('changes a waiting post from the app', async () => {
    await subscribe('creator');
    const { ask } = setup({});
    const { id } = await social.post(USER, { caption: 'Soon', accounts: [await join('x')], at: later(2).toISOString() });
    expect((await ask('PATCH', `/v1/social/posts/${id}`, { caption: 'Our secret cake', at: later(3).toISOString() })).status).toBe(204);
    expect(pfm.posts).toMatchObject([{ caption: 'Our secret cake' }]);
    expect((await ask('PATCH', `/v1/social/posts/${id}`, { caption: 'No time' })).status).toBe(422);
    expect((await ask('PATCH', '/v1/social/posts/nope', { caption: 'x', at: later(3).toISOString() })).status).toBe(422);
    expect(logged).not.toContain('secret');
  });
  it('tries a turned-down post again with the same id', async () => {
    await subscribe('creator');
    const order = { id: '00000000-0000-4000-8000-0000000000ab', caption: 'Hi', accounts: [await join('x')] };
    pfm.state.createStatus = 400;
    await expect(social.post(USER, order)).rejects.toThrow('turned down');
    pfm.state.createStatus = 200;
    expect((await social.post(USER, order)).id).toBe(order.id);
    expect(pfm.posts).toHaveLength(1);
  });
  it('answers the calendar, and refuses a stretch that is too long', async () => {
    await subscribe('creator');
    const { ask } = setup({});
    await social.post(USER, { caption: 'Soon', accounts: [await join('x')], at: later(2).toISOString() });
    const range = (from: Date, to: Date) => `/v1/social/posts?from=${from.toISOString()}&to=${to.toISOString()}`;
    expect(await (await ask('GET', range(later(0), later(42)))).json()).toMatchObject({ posts: [{ caption: 'Soon' }], more: false });
    expect((await ask('GET', range(later(0), later(60)))).status).toBe(422);
    expect((await ask('GET', '/v1/social/posts?from=x')).status).toBe(422);
    pfm.state.down = true;
    expect((await ask('GET', range(later(0), later(42)))).status).toBe(422);
  });
  it('is closed without a Post for Me key', async () => {
    const app = makeTestApp({ config });
    expect(await (await app.request('/v1/social', { headers: { Authorization: `Bearer ${TEST_TOKEN}` } })).json()).toMatchObject({ open: false });
  });
});

describe('from a chat', () => {
  const connect = async (withSocial: Social | null, at = '/mcp') => {
    const app = makeTestApp({ config, social: withSocial, studio: { info: async () => ({ credits: 0 }), models: async () => [] } as unknown as Studio, safety: fakeSafety(), connectAuth: { verify: async () => ({ userId: USER }) } });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`https://api.test${at}`), {
      fetch: ((url: string | URL, init?: RequestInit) => app.request(String(url), init)) as typeof fetch, requestInit: { headers: { Authorization: 'Bearer t' } },
    }));
    return client;
  };
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0].text;

  it('posts from the connection in Claude’s directory too', async () => {
    const client = await connect(social, '/mcp/social');
    expect(client.getInstructions()).toContain('wait for a clear yes');
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    // What Libertino confirms on the directory's form: descriptions don't steer the model or point to other tools.
    for (const tool of tools) {
      const said = JSON.stringify([tool.description, tool.inputSchema]);
      for (const other of names) if (other !== 'listen') expect(said, tool.name).not.toContain(other);
      expect(said, tool.name).not.toMatch(/list_models|other tools|only after|before you|first ask|you must|always show|never /i);
    }
    for (const name of ['list_accounts', 'post_to_social', 'list_posts', 'cancel_post', 'see_numbers']) expect(names).toContain(name);
    await subscribe('creator');
    const x = await join('x');
    expect(await call(client, 'post_to_social', { caption: 'Hello', accounts: [x] })).toContain('On its way to X (cafe)');
    await client.close();
  });

  it('lists, posts, looks and cancels', async () => {
    const client = await connect(social);
    expect(client.getInstructions()).toContain('wait for a clear yes');
    const without = await call(client, 'list_accounts');
    expect(without).toContain('Creator and Agency plans');
    // ChatGPT's directory allows no prices or payment links for plans.
    expect(without).not.toMatch(/https?:|\$\d/);
    const { tools } = await client.listTools();
    for (const { name, annotations } of tools) {
      for (const label of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) expect(annotations?.[label], `${name} ${label}`).toBeTypeOf('boolean');
    }
    expect(tools.find((t) => t.name === 'post_to_social')?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
    await subscribe('creator');
    const x = await join('x');
    const listed = await call(client, 'list_accounts');
    expect(listed).toContain(`${x}: X (cafe)\n1 of 5 accounts and 0 of 500 posts`);
    expect(listed).not.toMatch(/https?:/);
    const answer = await call(client, 'post_to_social', { caption: 'Tomorrow', accounts: [x], at: later(1).toISOString() });
    expect(answer).toContain('Scheduled for');
    const id = /id is ([\w-]+),/.exec(answer)![1];
    expect(await call(client, 'list_posts')).toContain(`${id}: scheduled`);
    expect(await call(client, 'cancel_post', { id })).toContain('won’t go out');
    expect(await call(client, 'see_numbers', { account: x })).toContain('likes 4, public_metrics.views 90');
  });
  it('has no posting tools when posting is off', async () => {
    const names = (await (await connect(null)).listTools()).tools.map((t) => t.name);
    expect(names).toContain('make_image');
    expect(names).not.toContain('post_to_social');
  });
});
