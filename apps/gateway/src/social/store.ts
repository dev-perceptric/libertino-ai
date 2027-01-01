import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { SocialPlanId } from '@libertino/contracts';

// Who has a social plan, and a line for each post that counts toward it. No captions and no account names.

export type SocialPlanRow = { id: SocialPlanId; extra: number; periodEnd: Date; renews: boolean; subscription: string; by: 'card' | 'apple' };
export type PostRow = { id: string; userId: string; providerId: string | null; goesOutAt: Date; cancelled: boolean; creations: string[] };
// With an `id`, asking again finds the same post.
export type NewPost = { id?: string; accounts: number; creations: string[]; goesOutAt: Date };

export type SocialStore = {
  plan(userId: string): Promise<SocialPlanRow | null>;
  // The name Post for Me knows a person by. Null until they first connect an account.
  ref(userId: string): Promise<string | null>;
  makeRef(userId: string): Promise<string>;
  used(userId: string, since: Date): Promise<number>;
  // Counts the post before it is sent, so two at once can't both take the last place.
  reserve(userId: string, post: NewPost, limit: number, since: Date): Promise<{ ok: true; id: string; again: boolean } | { ok: false; used: number }>;
  release(id: string): Promise<void>;
  sent(id: string, providerId: string): Promise<void>;
  cancelled(id: string): Promise<void>;
  moved(id: string, goesOutAt: Date): Promise<void>;
  post(userId: string, id: string): Promise<PostRow | null>;
  posts(userId: string, options: { limit: number; waiting?: boolean }): Promise<PostRow[]>;
  // Posts whose time falls in this stretch, soonest first.
  between(userId: string, from: Date, to: Date, limit: number): Promise<PostRow[]>;
  // Whether a post that hasn't gone out yet needs this creation.
  isWaitingFor(userId: string, creationId: string): Promise<boolean>;
  // Waiting posts of people whose plan has ended.
  unpaid(): Promise<PostRow[]>;
  // People whose last plan ended this many days ago or more.
  gone(days: number): Promise<{ userId: string; ref: string }[]>;
  forget(userId: string): Promise<void>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Stripe keeps retrying a past_due card.
const PAYING = ['active', 'trialing', 'past_due'];
const PRODUCTS = ['creator', 'agency'];

type Raw = { id: string; user_id: string; provider_id: string | null; goes_out_at: Date; cancelled_at: Date | null; creations: string[] };
const toRow = (r: Raw): PostRow => ({ id: r.id, userId: r.user_id, providerId: r.provider_id, goesOutAt: r.goes_out_at, cancelled: r.cancelled_at !== null, creations: r.creations });

export const createSocialStore = (sql: Sql): SocialStore => ({
  async plan(userId) {
    const rows = await sql<{ product: SocialPlanId; extra_accounts: number; current_period_end: Date; cancel_at_period_end: boolean; external_id: string; provider: string }[]>`
      select product, extra_accounts, current_period_end, cancel_at_period_end, external_id, provider from public.subscriptions
      where user_id = ${userId} and product = any(${PRODUCTS}) and status = any(${PAYING}) and current_period_end > now()
      order by product = 'agency' desc, extra_accounts desc, current_period_end desc limit 1`;
    const r = rows[0];
    if (!r) return null;
    return { id: r.product, extra: r.extra_accounts, periodEnd: r.current_period_end, renews: !r.cancel_at_period_end, subscription: r.external_id, by: r.provider === 'apple' ? 'apple' : 'card' };
  },
  async ref(userId) {
    const rows = await sql<{ ref: string }[]>`select ref from public.social_people where user_id = ${userId}`;
    return rows[0]?.ref ?? null;
  },
  async makeRef(userId) {
    await sql`insert into public.social_people (user_id) values (${userId}) on conflict do nothing`;
    const rows = await sql<{ ref: string }[]>`select ref from public.social_people where user_id = ${userId}`;
    return rows[0].ref;
  },
  async used(userId, since) {
    const rows = await sql<{ n: number }[]>`
      select coalesce(sum(accounts), 0)::int as n from public.social_posts where user_id = ${userId} and cancelled_at is null and created_at >= ${since}`;
    return rows[0].n;
  },
  async reserve(userId, post, limit, since) {
    return sql.begin(async (tx) => {
      // The lock makes a second post from the same person wait its turn.
      await tx`select 1 from public.social_people where user_id = ${userId} for update`;
      if (post.id) {
        const before = await tx<{ id: string }[]>`select id from public.social_posts where id = ${post.id} and user_id = ${userId}`;
        if (before[0]) return { ok: true, id: post.id, again: true } as const;
      }
      const rows = await tx<{ n: number }[]>`
        select coalesce(sum(accounts), 0)::int as n from public.social_posts where user_id = ${userId} and cancelled_at is null and created_at >= ${since}`;
      const used = rows[0].n;
      if (used + post.accounts > limit) return { ok: false, used } as const;
      const made = await tx<{ id: string }[]>`
        insert into public.social_posts (id, user_id, accounts, creations, goes_out_at)
        values (${post.id ?? randomUUID()}, ${userId}, ${post.accounts}, ${post.creations}::uuid[], ${post.goesOutAt}) returning id`;
      return { ok: true, id: made[0].id, again: false } as const;
    });
  },
  async release(id) {
    await sql`delete from public.social_posts where id = ${id}`;
  },
  async sent(id, providerId) {
    await sql`update public.social_posts set provider_id = ${providerId} where id = ${id}`;
  },
  async cancelled(id) {
    await sql`update public.social_posts set cancelled_at = now() where id = ${id} and cancelled_at is null`;
  },
  async moved(id, goesOutAt) {
    await sql`update public.social_posts set goes_out_at = ${goesOutAt} where id = ${id} and cancelled_at is null`;
  },
  async post(userId, id) {
    if (!UUID.test(id)) return null;
    const rows = await sql<Raw[]>`select * from public.social_posts where id = ${id} and user_id = ${userId}`;
    return rows[0] ? toRow(rows[0]) : null;
  },
  async posts(userId, { limit, waiting }) {
    const rows = await sql<Raw[]>`
      select * from public.social_posts where user_id = ${userId} and cancelled_at is null
      ${waiting ? sql`and goes_out_at > now() order by goes_out_at` : sql`order by created_at desc`} limit ${limit}`;
    return rows.map(toRow);
  },
  async between(userId, from, to, limit) {
    const rows = await sql<Raw[]>`
      select * from public.social_posts where user_id = ${userId} and cancelled_at is null and goes_out_at >= ${from} and goes_out_at < ${to}
      order by goes_out_at, id limit ${limit}`;
    return rows.map(toRow);
  },
  async isWaitingFor(userId, creationId) {
    if (!UUID.test(creationId)) return false;
    const rows = await sql`
      select 1 from public.social_posts
      where user_id = ${userId} and ${creationId}::uuid = any(creations) and cancelled_at is null and goes_out_at > now() limit 1`;
    return rows.length > 0;
  },
  async unpaid() {
    const rows = await sql<Raw[]>`
      select p.* from public.social_posts p where p.cancelled_at is null and p.goes_out_at > now() and not exists (
        select 1 from public.subscriptions s
        where s.user_id = p.user_id and s.product = any(${PRODUCTS}) and s.status = any(${PAYING}) and s.current_period_end > now())`;
    return rows.map(toRow);
  },
  async gone(days) {
    const rows = await sql<{ user_id: string; ref: string }[]>`
      select user_id, ref from public.social_people p where not exists (
        select 1 from public.subscriptions s
        where s.user_id = p.user_id and s.product = any(${PRODUCTS}) and s.current_period_end > now() - make_interval(days => ${days}::int))`;
    return rows.map((r) => ({ userId: r.user_id, ref: r.ref }));
  },
  async forget(userId) {
    await sql`delete from public.social_people where user_id = ${userId}`;
  },
});
