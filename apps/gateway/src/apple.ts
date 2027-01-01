import { readFileSync } from 'node:fs';
import { AutoRenewStatus, Environment, SignedDataVerifier, VerificationException, VerificationStatus } from '@apple/app-store-server-library';
import { APPLE_PLANS, APPLE_PRODUCTS, CREDITS_PER_DOLLAR, type AppleReceiptAnswer, type CreditAmount, type SocialPlanId } from '@libertino/contracts';
import type { Handler } from 'hono';
import { z } from 'zod';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';

// Credits and plans bought in the iPhone app. Apple signs every payment, and the signature is checked against Apple's own root
// certificate, so there is no key to keep. Apple gets the checkout id, never a user id or email.

const BUNDLE_ID = 'chat.libertino.app';
const HTTP = { badRequest: 400, unprocessable: 422, serverError: 500, unavailable: 503 } as const;
// The library asks for the app's number for live payments, but reads it only in parts that aren't used here.
const ANY_APP_NUMBER = 0;

export type ApplePayment = {
  id: string; checkoutId: string; productId: string; quantity: number; test: boolean;
  refundedAt: Date | null;
  // The month a plan's payment is for. `replaced` once someone moved to another plan partway through it.
  plan: { id: string; start: Date; end: Date; replaced: boolean } | null;
};

export type AppleReceipts = {
  // Null for anything Apple didn't sign for this app. Throws AppleUnavailableError when Apple can't be asked right now.
  read(signed: string): Promise<ApplePayment | null>;
  // Whether a plan goes on after this month. Null when Apple didn't sign it.
  renews(signed: string): Promise<boolean | null>;
};

export class AppleUnavailableError extends Error {}

const appleRoot = () => readFileSync(new URL('./AppleRootCA-G3.cer', import.meta.url));

export const createAppleReceipts = ({ root = appleRoot(), askApple = true }: { root?: Buffer; askApple?: boolean } = {}): AppleReceipts => {
  const live = new SignedDataVerifier([root], askApple, Environment.PRODUCTION, BUNDLE_ID, ANY_APP_NUMBER);
  const test = new SignedDataVerifier([root], askApple, Environment.SANDBOX, BUNDLE_ID);
  const open = async <T>(read: (by: SignedDataVerifier) => Promise<T>): Promise<T | null> => {
    try {
      return await read(live).catch((error: unknown) => {
        if (error instanceof VerificationException && error.status === VerificationStatus.INVALID_ENVIRONMENT) return read(test);
        throw error;
      });
    } catch (error) {
      if (error instanceof VerificationException && error.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE) throw new AppleUnavailableError();
      return null;
    }
  };
  return {
    async read(signed) {
      const t = await open((by) => by.verifyAndDecodeTransaction(signed));
      if (!t?.transactionId || !t.productId || !t.appAccountToken) return null;
      return {
        id: t.transactionId, checkoutId: t.appAccountToken.toLowerCase(), productId: t.productId, quantity: t.quantity ?? 1,
        test: t.environment !== Environment.PRODUCTION, refundedAt: t.revocationDate === undefined ? null : new Date(t.revocationDate),
        plan: t.originalTransactionId && t.purchaseDate && t.expiresDate
          ? { id: t.originalTransactionId, start: new Date(t.purchaseDate), end: new Date(t.expiresDate), replaced: t.isUpgraded === true } : null,
      };
    },
    async renews(signed) {
      const r = await open((by) => by.verifyAndDecodeRenewalInfo(signed));
      return r ? r.autoRenewStatus === AutoRenewStatus.ON : null;
    },
  };
};

// Whose payment it was. Null for one that fits no checkout of ours.
type Settled = { userId: string } | null;

// Adds the credits for a payment, or takes them back after a refund. Safe to repeat.
const settleCredits = async (deps: AppDeps, payment: ApplePayment): Promise<Settled> => {
  const checkout = await deps.credits.checkout(payment.checkoutId);
  if (checkout?.provider !== 'apple' || payment.quantity !== 1 || payment.productId !== APPLE_PRODUCTS[checkout.dollars as CreditAmount]) return null;
  const credits = checkout.dollars * CREDITS_PER_DOLLAR;
  const { userId } = checkout;
  if (!payment.refundedAt) return (await deps.credits.applePurchase({ transactionId: payment.id, checkoutId: payment.checkoutId, userId, credits, test: payment.test })) ? { userId } : null;
  const added = await deps.credits.appleCredits(payment.id);
  if (added) await deps.credits.reverse(payment.checkoutId, userId, added);
  return { userId };
};

const planOf = (productId: string) => (Object.keys(APPLE_PLANS) as SocialPlanId[]).find((id) => APPLE_PLANS[id] === productId);

// Saves the month a plan's payment is for, or ends the plan after a refund. Only the person who bought it, logged in, can
// add a plan that isn't here yet. Apple's notices only change one, so none brings back an account that was deleted.
const settlePlan = async (deps: AppDeps, payment: ApplePayment, product: SocialPlanId, { renews = null, caller }: { renews?: boolean | null; caller?: string }): Promise<Settled> => {
  const checkout = await deps.billing.checkout(payment.checkoutId);
  if (checkout?.provider !== 'apple' || !payment.plan) return null;
  const { userId } = checkout;
  const { id, start, end, replaced } = payment.plan;
  if (!replaced) await deps.billing.saveApplePlan({ id, userId, product, at: payment.refundedAt ?? start, periodEnd: end, refunded: payment.refundedAt !== null, renews }, caller === userId);
  return { userId };
};

const settle = (deps: AppDeps, payment: ApplePayment, by: { renews?: boolean | null; caller?: string }): Promise<Settled> => {
  const plan = planOf(payment.productId);
  return plan ? settlePlan(deps, payment, plan, by) : settleCredits(deps, payment);
};

const ReceiptSchema = z.object({ transaction: z.string().min(1) });

// The app sends what Apple gave it, for credits and plans alike. They go to whoever started the checkout.
export const createAppleReceiptRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ReceiptSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  try {
    const payment = await deps.apple.read(parsed.data.transaction);
    const caller = c.get('userId');
    const settled = payment && (await settle(deps, payment, { caller }));
    if (!settled) return c.json({ error: 'bad_receipt' }, HTTP.badRequest);
    return c.json({ credits: await deps.credits.balance(caller), yours: settled.userId === caller } satisfies AppleReceiptAnswer);
  } catch (error) {
    if (!(error instanceof AppleUnavailableError)) throw error;
    deps.logger.error({ msg: 'billing', code: 'apple_unavailable' });
    return c.json({ error: 'provider_failed' }, HTTP.unavailable);
  }
};

const middleOf = (jws: string): unknown => {
  try {
    return JSON.parse(Buffer.from(jws.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};
const NoticeSchema = z.object({ data: z.object({ signedTransactionInfo: z.string().min(1), signedRenewalInfo: z.string().min(1).optional() }) });

// Apple's notices, such as a refund, a renewal or a plan that was cancelled. The payment and the renewal inside carry
// their own signatures, so those are the only parts trusted here. Any other notice is thanked and left alone.
export const createAppleWebhook = (deps: AppDeps): Handler => async (c) => {
  const body = z.object({ signedPayload: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'invalid_request' }, HTTP.badRequest);
  const notice = NoticeSchema.safeParse(middleOf(body.data.signedPayload));
  if (!notice.success) return c.json({ received: true });
  try {
    const { signedTransactionInfo, signedRenewalInfo } = notice.data.data;
    const payment = await deps.apple.read(signedTransactionInfo);
    if (!payment) return c.json({ error: 'bad_signature' }, HTTP.badRequest);
    await settle(deps, payment, { renews: signedRenewalInfo ? await deps.apple.renews(signedRenewalInfo) : null });
    return c.json({ received: true });
  } catch {
    // Apple sends it again later.
    deps.logger.error({ msg: 'billing', code: 'apple_notice_failed' });
    return c.json({ error: 'retry' }, HTTP.serverError);
  }
};
