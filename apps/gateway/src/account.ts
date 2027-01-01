import type { Handler } from 'hono';
import type { Sql } from 'postgres';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';
import { ProviderError, stripeCall } from './billing.js';
import { OrderProblem } from './studio/studio.js';

// Deleting an account. Plans stop first, then social accounts are signed out, then everything kept here goes. Each step
// is safe to repeat, so if one fails the person can press the button again. Clerk's side is deleted by the app itself.

const HTTP = { noContent: 204, unprocessable: 422, badGateway: 502 } as const;
const ENDED = ['canceled', 'incomplete_expired'];
const STILL_MAKING = 'Something is still being made. Please wait for it to finish, and then you can delete your account.';

export type AccountStore = {
  working(userId: string): Promise<boolean>;
  // Card plans at Stripe that haven't ended.
  cardPlans(userId: string): Promise<string[]>;
  // Answers the names of the files to delete. Null when something is still being made, and then nothing is deleted.
  remove(userId: string): Promise<string[] | null>;
};

export const createAccountStore = (sql: Sql): AccountStore => ({
  async working(userId) {
    return (await sql`select 1 from public.creations where user_id = ${userId} and status = 'working' limit 1`).length > 0;
  },
  async cardPlans(userId) {
    const rows = await sql<{ external_id: string }[]>`
      select external_id from public.subscriptions where user_id = ${userId} and provider = 'stripe' and status <> all(${ENDED})`;
    return rows.map((r) => r.external_id);
  },
  async remove(userId) {
    return sql.begin(async (tx) => {
      // The same lock a new creation takes, so none can start in between.
      await tx`select 1 from public.credit_balances where user_id = ${userId} for update`;
      if ((await tx`select 1 from public.creations where user_id = ${userId} and status = 'working' limit 1`).length > 0) return null;
      const made = await tx<{ file: string | null }[]>`delete from public.creations where user_id = ${userId} returning file`;
      await tx`delete from public.social_posts where user_id = ${userId}`;
      await tx`delete from public.social_people where user_id = ${userId}`;
      await tx`delete from public.subscriptions where user_id = ${userId}`;
      await tx`delete from public.stripe_customers where user_id = ${userId}`;
      await tx`delete from public.credit_entries where user_id = ${userId}`;
      await tx`delete from public.credit_balances where user_id = ${userId}`;
      await tx`delete from public.usage_daily where user_id = ${userId}`;
      await tx`delete from public.profiles where user_id = ${userId}`;
      return made.flatMap((r) => (r.file ? [r.file] : []));
    });
  },
});

const stopCardPlan = async (deps: AppDeps, id: string) => {
  const at = `/subscriptions/${encodeURIComponent(id)}`;
  const { status } = await stripeCall(deps, at);
  if (!ENDED.includes(String(status))) await stripeCall(deps, at, undefined, undefined, 'DELETE');
};

export const createDeleteAccountRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const userId = c.get('userId');
  const wait = () => c.json({ error: 'problem', message: STILL_MAKING }, HTTP.unprocessable);
  if (await deps.accounts.working(userId)) return wait();
  try {
    for (const plan of await deps.accounts.cardPlans(userId)) await stopCardPlan(deps, plan);
    await deps.social?.leave(userId);
  } catch (error) {
    if (error instanceof OrderProblem) return c.json({ error: 'problem', message: error.message }, HTTP.unprocessable);
    if (!(error instanceof ProviderError) && !(error instanceof DOMException) && !(error instanceof TypeError)) throw error;
    deps.logger.error({ msg: 'account', code: 'provider_failed' });
    return c.json({ error: 'provider_failed' }, HTTP.badGateway);
  }
  const files = await deps.accounts.remove(userId);
  if (!files) return wait();
  await deps.media?.remove(files).catch(() => deps.logger.error({ msg: 'account', code: 'files_left' }));
  return c.body(null, HTTP.noContent);
};
