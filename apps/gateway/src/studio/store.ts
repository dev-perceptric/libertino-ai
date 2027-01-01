import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { Creation, CreationKind, CreditLine } from '@libertino/contracts';
import { KEEP_DAYS } from '@libertino/contracts';
import type { PaymentProvider } from '../db.js';

// Credits and creations. A balance only ever changes together with a line in credit_entries, in one transaction.

export type NewCreation = {
  // Chosen by the phone app, so the same tap sent twice is one creation.
  id?: string;
  userId: string;
  kind: CreationKind;
  source: Creation['source'];
  model: string | null;
  credits: number;
  costUsd: number | null;
};

export type FinishedFile = { file: string; mime: string; bytes: number; seconds: number | null; width: number | null; height: number | null };

export type CreationRow = {
  id: string;
  userId: string;
  kind: CreationKind;
  source: Creation['source'];
  model: string | null;
  status: Creation['status'];
  credits: number;
  refunded: boolean;
  providerJob: string | null;
  file: string | null;
  mime: string | null;
  seconds: number | null;
  width: number | null;
  height: number | null;
  problem: string | null;
  createdAt: Date;
};

// `again` means this id was already started, and nothing was taken now.
export type Started = { ok: true; id: string; credits: number; again?: true } | { ok: false; reason: 'not_enough' | 'too_many'; credits: number };

export type StudioStore = {
  balance(userId: string): Promise<number>;
  hasPaid(userId: string): Promise<boolean>;
  // The lines behind the balance, newest first.
  lines(userId: string, options: { limit: number; before?: string }): Promise<CreditLine[]>;
  // What was spent and not given back, by the hour.
  used(userId: string, days: number): Promise<{ at: string; credits: number }[]>;
  createCheckout(userId: string, provider: CreditProvider, dollars: number): Promise<string>;
  checkout(id: string): Promise<{ userId: string; provider: CreditProvider; dollars: number } | null>;
  // Adds the credits for an Apple payment once. False when the checkout was already paid by another one.
  applePurchase(payment: { transactionId: string; checkoutId: string; userId: string; credits: number; test: boolean }): Promise<boolean>;
  // How many credits an Apple payment added.
  appleCredits(transactionId: string): Promise<number | null>;
  // Adds bought credits. The second call for the same checkout adds nothing and answers false.
  purchase(checkoutId: string, userId: string, credits: number): Promise<boolean>;
  // Takes credits back after a refunded payment, down to zero at most. `total` is everything refunded so far.
  reverse(checkoutId: string, userId: string, total: number): Promise<void>;
  // Takes the credits and adds the creation together, or does neither.
  start(creation: NewCreation, maxWorking: number): Promise<Started>;
  // Takes credits for something that leaves no creation behind, and gives them back if it failed.
  charge(userId: string, credits: number): Promise<{ ok: true; ref: string; credits: number } | { ok: false; credits: number }>;
  giveBack(userId: string, ref: string, credits: number): Promise<void>;
  setJob(id: string, providerJob: string): Promise<void>;
  finish(id: string, file: FinishedFile, costUsd: number | null): Promise<void>;
  // Marks it failed and gives the credits back, once.
  fail(id: string, problem: string): Promise<void>;
  get(userId: string, id: string): Promise<CreationRow | null>;
  list(userId: string, options: { limit: number; before?: string; kind?: CreationKind }): Promise<CreationRow[]>;
  working(): Promise<CreationRow[]>;
  // Deletes one creation or, for old ones, all past their time. Answers the file names to remove.
  remove(userId: string, id: string): Promise<string | null>;
  removeOld(): Promise<string[]>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CreditProvider = PaymentProvider | 'apple';
const WAYS = { stripe: 'card', nowpayments: 'crypto', apple: 'apple' } as const;
// TestFlight and App Review pay with test money, which still makes real things. This is all one person gets that way.
const MOST_TEST_CREDITS = 1000;

const LINE_ID = /^\d{1,18}$/;

type LineRaw = {
  id: string; kind: CreditLine['kind']; credits: number; created_at: Date;
  made_kind: CreationKind | null; source: Creation['source'] | null; model: string | null; provider: CreditProvider | null;
};

type Raw = {
  id: string; user_id: string; kind: CreationKind; source: Creation['source']; model: string | null; status: Creation['status']; credits: number;
  refunded: boolean; provider_job: string | null; file: string | null; mime: string | null; seconds: number | null; width: number | null;
  height: number | null; problem: string | null; created_at: Date;
};

const toRow = (r: Raw): CreationRow => ({
  id: r.id, userId: r.user_id, kind: r.kind, source: r.source, model: r.model, status: r.status, credits: r.credits, refunded: r.refunded,
  providerJob: r.provider_job, file: r.file, mime: r.mime, seconds: r.seconds, width: r.width, height: r.height, problem: r.problem, createdAt: r.created_at,
});

export const createStudioStore = (sql: Sql): StudioStore => ({
  async balance(userId) {
    const rows = await sql<{ credits: number }[]>`select credits from public.credit_balances where user_id = ${userId}`;
    return rows[0]?.credits ?? 0;
  },
  async hasPaid(userId) {
    // Credits bought once, or a social plan that is running now.
    const rows = await sql<{ paid: boolean }[]>`
      select exists (select 1 from public.credit_entries where user_id = ${userId} and kind = 'purchase')
          or exists (select 1 from public.subscriptions where user_id = ${userId} and product <> 'pro'
                     and status in ('active', 'trialing', 'past_due') and current_period_end > now()) as paid`;
    return rows[0].paid;
  },
  async lines(userId, { limit, before }) {
    const older = before && LINE_ID.test(before) ? sql`and e.id < ${before}::bigint` : sql``;
    const rows = await sql<LineRaw[]>`
      select e.id::text as id, e.kind, e.credits, e.created_at, c.kind as made_kind, c.source, c.model, p.provider
      from public.credit_entries e
      left join public.creations c on e.kind in ('spend', 'refund') and c.id::text = e.ref and c.user_id = e.user_id
      left join public.credit_checkouts p on e.kind in ('purchase', 'reversal') and p.id::text = split_part(e.ref, ':', 1) and p.user_id = e.user_id
      where e.user_id = ${userId} ${older} order by e.id desc limit ${limit}`;
    return rows.map((r) => ({
      id: r.id, kind: r.kind, credits: r.credits, at: r.created_at.toISOString(),
      made: r.made_kind && r.source ? { kind: r.made_kind, source: r.source, model: r.model } : null,
      way: r.provider ? WAYS[r.provider] : null,
    }));
  },
  async used(userId, days) {
    const rows = await sql<{ at: Date; credits: number }[]>`
      select date_trunc('hour', e.created_at) as at, -sum(e.credits)::int as credits from public.credit_entries e
      where e.user_id = ${userId} and e.kind = 'spend' and e.created_at > now() - make_interval(days => ${days}::int)
        and not exists (select 1 from public.credit_entries r where r.kind = 'refund' and r.ref = e.ref)
      group by 1 order by 1`;
    return rows.map((r) => ({ at: r.at.toISOString(), credits: r.credits }));
  },
  async createCheckout(userId, provider, dollars) {
    const rows = await sql<{ id: string }[]>`
      insert into public.credit_checkouts (user_id, provider, dollars) values (${userId}, ${provider}, ${dollars}) returning id`;
    return rows[0].id;
  },
  async checkout(id) {
    if (!UUID.test(id)) return null;
    const rows = await sql<{ user_id: string; provider: CreditProvider; dollars: number }[]>`
      select user_id, provider, dollars from public.credit_checkouts where id = ${id}`;
    return rows[0] ? { userId: rows[0].user_id, provider: rows[0].provider, dollars: rows[0].dollars } : null;
  },
  async purchase(checkoutId, userId, credits) {
    return sql.begin(async (tx) => {
      const added = await tx`
        insert into public.credit_entries (user_id, kind, ref, credits) values (${userId}, 'purchase', ${checkoutId}, ${credits})
        on conflict (kind, ref) do nothing returning id`;
      if (added.length === 0) return false;
      await tx`
        insert into public.credit_balances (user_id, credits) values (${userId}, ${credits})
        on conflict (user_id) do update set credits = credit_balances.credits + excluded.credits`;
      return true;
    });
  },
  async applePurchase(p) {
    return sql.begin(async (tx) => {
      await tx`insert into public.credit_balances (user_id, credits) values (${p.userId}, 0) on conflict do nothing`;
      await tx`select 1 from public.credit_balances where user_id = ${p.userId} for update`;
      const before = await tx<{ checkout_id: string }[]>`
        select checkout_id from public.apple_purchases where transaction_id = ${p.transactionId} or checkout_id = ${p.checkoutId}`;
      if (before.length > 0) return before.length === 1 && before[0].checkout_id === p.checkoutId && (await tx`
        select 1 from public.apple_purchases where transaction_id = ${p.transactionId}`).length === 1;
      let credits = p.credits;
      if (p.test) {
        const had = await tx<{ n: number }[]>`
          select coalesce(sum(a.credits), 0)::int as n from public.apple_purchases a
          join public.credit_checkouts c on c.id = a.checkout_id where a.test and c.user_id = ${p.userId}`;
        credits = Math.max(0, Math.min(credits, MOST_TEST_CREDITS - had[0].n));
      }
      await tx`insert into public.apple_purchases (transaction_id, checkout_id, test, credits) values (${p.transactionId}, ${p.checkoutId}, ${p.test}, ${credits})`;
      await tx`insert into public.credit_entries (user_id, kind, ref, credits) values (${p.userId}, 'purchase', ${p.checkoutId}, ${credits})`;
      await tx`update public.credit_balances set credits = credits + ${credits} where user_id = ${p.userId}`;
      return true;
    });
  },
  async appleCredits(transactionId) {
    const rows = await sql<{ credits: number }[]>`select credits from public.apple_purchases where transaction_id = ${transactionId}`;
    return rows[0]?.credits ?? null;
  },
  async reverse(checkoutId, userId, total) {
    await sql.begin(async (tx) => {
      const held = await tx<{ credits: number }[]>`select credits from public.credit_balances where user_id = ${userId} for update`;
      const before = await tx<{ asked: number }[]>`
        select coalesce(max(split_part(ref, ':', 2)::int), 0) as asked from public.credit_entries
        where kind = 'reversal' and user_id = ${userId} and ref like ${`${checkoutId}:%`}`;
      const take = Math.min(held[0]?.credits ?? 0, total - before[0].asked);
      if (total <= before[0].asked) return;
      await tx`insert into public.credit_entries (user_id, kind, ref, credits) values (${userId}, 'reversal', ${`${checkoutId}:${total}`}, ${-take})`;
      await tx`update public.credit_balances set credits = credits - ${take} where user_id = ${userId}`;
    });
  },
  async start(c, maxWorking) {
    return sql.begin(async (tx) => {
      await tx`insert into public.credit_balances (user_id, credits) values (${c.userId}, 0) on conflict do nothing`;
      // Locking the balance also keeps two starts from one person from both passing the limit below.
      const held = await tx<{ credits: number }[]>`select credits from public.credit_balances where user_id = ${c.userId} for update`;
      const credits = held[0].credits;
      if (c.id) {
        const known = await tx`select 1 from public.creations where id = ${c.id} and user_id = ${c.userId}`;
        if (known.length > 0) return { ok: true, id: c.id, credits, again: true } as const;
      }
      const busy = await tx<{ n: number }[]>`select count(*)::int as n from public.creations where user_id = ${c.userId} and status = 'working'`;
      if (busy[0].n >= maxWorking) return { ok: false, reason: 'too_many', credits } as const;
      if (credits < c.credits) return { ok: false, reason: 'not_enough', credits } as const;
      const rows = await tx<{ id: string }[]>`
        insert into public.creations (id, user_id, kind, source, model, credits, cost_usd)
        values (${c.id ?? randomUUID()}, ${c.userId}, ${c.kind}, ${c.source}, ${c.model}, ${c.credits}, ${c.costUsd}) returning id`;
      const id = rows[0].id;
      if (c.credits > 0) {
        await tx`insert into public.credit_entries (user_id, kind, ref, credits) values (${c.userId}, 'spend', ${id}, ${-c.credits})`;
        await tx`update public.credit_balances set credits = credits - ${c.credits} where user_id = ${c.userId}`;
      }
      return { ok: true, id, credits: credits - c.credits } as const;
    });
  },
  async charge(userId, credits) {
    return sql.begin(async (tx) => {
      const left = await tx<{ credits: number }[]>`
        update public.credit_balances set credits = credits - ${credits} where user_id = ${userId} and credits >= ${credits} returning credits`;
      if (left.length === 0) {
        const held = await tx<{ credits: number }[]>`select credits from public.credit_balances where user_id = ${userId}`;
        return { ok: false, credits: held[0]?.credits ?? 0 } as const;
      }
      const ref = randomUUID();
      await tx`insert into public.credit_entries (user_id, kind, ref, credits) values (${userId}, 'spend', ${ref}, ${-credits})`;
      return { ok: true, ref, credits: left[0].credits } as const;
    });
  },
  async giveBack(userId, ref, credits) {
    await sql.begin(async (tx) => {
      const added = await tx`
        insert into public.credit_entries (user_id, kind, ref, credits) values (${userId}, 'refund', ${ref}, ${credits})
        on conflict (kind, ref) do nothing returning id`;
      if (added.length > 0) await tx`update public.credit_balances set credits = credits + ${credits} where user_id = ${userId}`;
    });
  },
  async setJob(id, providerJob) {
    await sql`update public.creations set provider_job = ${providerJob} where id = ${id}`;
  },
  async finish(id, f, costUsd) {
    await sql`
      update public.creations set status = 'done', file = ${f.file}, mime = ${f.mime}, bytes = ${f.bytes}, seconds = ${f.seconds},
        width = ${f.width}, height = ${f.height}, cost_usd = coalesce(${costUsd}, cost_usd), provider_job = null, finished_at = now()
      where id = ${id} and status = 'working'`;
  },
  async fail(id, problem) {
    await sql.begin(async (tx) => {
      const rows = await tx<{ user_id: string; credits: number }[]>`
        update public.creations set status = 'failed', problem = ${problem}, refunded = credits > 0, provider_job = null, finished_at = now()
        where id = ${id} and status = 'working' returning user_id, credits`;
      const row = rows[0];
      if (!row || row.credits === 0) return;
      await tx`insert into public.credit_entries (user_id, kind, ref, credits) values (${row.user_id}, 'refund', ${id}, ${row.credits})`;
      await tx`update public.credit_balances set credits = credits + ${row.credits} where user_id = ${row.user_id}`;
    });
  },
  async get(userId, id) {
    if (!UUID.test(id)) return null;
    const rows = await sql<Raw[]>`select * from public.creations where id = ${id} and user_id = ${userId}`;
    return rows[0] ? toRow(rows[0]) : null;
  },
  async list(userId, { limit, before, kind }) {
    const from = before && UUID.test(before)
      ? sql`and (created_at, id) < (select created_at, id from public.creations where id = ${before} and user_id = ${userId})`
      : sql``;
    const only = kind ? sql`and kind = ${kind}` : sql``;
    const rows = await sql<Raw[]>`
      select * from public.creations where user_id = ${userId} ${from} ${only} order by created_at desc, id desc limit ${limit}`;
    return rows.map(toRow);
  },
  async working() {
    const rows = await sql<Raw[]>`select * from public.creations where status = 'working'`;
    return rows.map(toRow);
  },
  async remove(userId, id) {
    if (!UUID.test(id)) return null;
    const rows = await sql<{ file: string | null }[]>`
      delete from public.creations where id = ${id} and user_id = ${userId} and status <> 'working' returning file`;
    return rows[0]?.file ?? null;
  },
  async removeOld() {
    const rows = await sql<{ file: string | null }[]>`
      delete from public.creations where status <> 'working' and created_at < now() - make_interval(days => ${KEEP_DAYS}::int) returning file`;
    return rows.flatMap((r) => (r.file ? [r.file] : []));
  },
});
