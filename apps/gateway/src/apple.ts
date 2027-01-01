import { readFileSync } from 'node:fs';
import { Environment, SignedDataVerifier, VerificationException, VerificationStatus } from '@apple/app-store-server-library';
import { APPLE_PRODUCTS, CREDITS_PER_DOLLAR, type CreditAmount } from '@libertino/contracts';
import type { Handler } from 'hono';
import { z } from 'zod';
import type { AppDeps } from './app.js';
import type { AuthEnv } from './auth.js';

// Credits bought in the iPhone app. Apple signs every payment, and the signature is checked against Apple's own root
// certificate, so there is no key to keep. Apple gets the checkout id, never a user id or email.

const BUNDLE_ID = 'chat.libertino.app';
const HTTP = { badRequest: 400, unprocessable: 422, serverError: 500, unavailable: 503 } as const;
// The library asks for the app's number for live payments, but reads it only in parts that aren't used here.
const ANY_APP_NUMBER = 0;

export type ApplePayment = { id: string; checkoutId: string; productId: string; quantity: number; test: boolean; refunded: boolean };

export type AppleReceipts = {
  // Null for anything Apple didn't sign for this app. Throws AppleUnavailableError when Apple can't be asked right now.
  read(signed: string): Promise<ApplePayment | null>;
};

export class AppleUnavailableError extends Error {}

const appleRoot = () => readFileSync(new URL('./AppleRootCA-G3.cer', import.meta.url));

export const createAppleReceipts = ({ root = appleRoot(), askApple = true }: { root?: Buffer; askApple?: boolean } = {}): AppleReceipts => {
  const live = new SignedDataVerifier([root], askApple, Environment.PRODUCTION, BUNDLE_ID, ANY_APP_NUMBER);
  const test = new SignedDataVerifier([root], askApple, Environment.SANDBOX, BUNDLE_ID);
  const open = async (signed: string) => {
    try {
      return await live.verifyAndDecodeTransaction(signed);
    } catch (error) {
      if (error instanceof VerificationException && error.status === VerificationStatus.INVALID_ENVIRONMENT) return test.verifyAndDecodeTransaction(signed);
      throw error;
    }
  };
  return {
    async read(signed) {
      try {
        const t = await open(signed);
        if (!t.transactionId || !t.productId || !t.appAccountToken) return null;
        return {
          id: t.transactionId, checkoutId: t.appAccountToken.toLowerCase(), productId: t.productId, quantity: t.quantity ?? 1,
          test: t.environment !== Environment.PRODUCTION, refunded: t.revocationDate !== undefined,
        };
      } catch (error) {
        if (error instanceof VerificationException && error.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE) throw new AppleUnavailableError();
        return null;
      }
    },
  };
};

// Adds the credits for a payment, or takes them back after a refund. Safe to repeat.
const settle = async (deps: AppDeps, payment: ApplePayment): Promise<boolean> => {
  const checkout = await deps.credits.checkout(payment.checkoutId);
  if (checkout?.provider !== 'apple' || payment.quantity !== 1 || payment.productId !== APPLE_PRODUCTS[checkout.dollars as CreditAmount]) return false;
  const credits = checkout.dollars * CREDITS_PER_DOLLAR;
  if (!payment.refunded) return deps.credits.applePurchase({ transactionId: payment.id, checkoutId: payment.checkoutId, userId: checkout.userId, credits, test: payment.test });
  const added = await deps.credits.appleCredits(payment.id);
  if (added) await deps.credits.reverse(payment.checkoutId, checkout.userId, added);
  return true;
};

const ReceiptSchema = z.object({ transaction: z.string().min(1) });

// The app sends what Apple gave it. The credits go to whoever started the checkout.
export const createAppleCreditsRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const parsed = ReceiptSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  try {
    const payment = await deps.apple.read(parsed.data.transaction);
    if (!payment || !(await settle(deps, payment))) return c.json({ error: 'bad_receipt' }, HTTP.badRequest);
    return c.json({ credits: await deps.credits.balance(c.get('userId')) });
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
const NoticeSchema = z.object({ data: z.object({ signedTransactionInfo: z.string().min(1) }) });

// Apple's notices, such as a refund. The payment inside carries its own signature and says whether it was refunded, so
// that is the only part trusted here. Any other notice is thanked and left alone.
export const createAppleWebhook = (deps: AppDeps): Handler => async (c) => {
  const body = z.object({ signedPayload: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'invalid_request' }, HTTP.badRequest);
  const notice = NoticeSchema.safeParse(middleOf(body.data.signedPayload));
  if (!notice.success) return c.json({ received: true });
  try {
    const payment = await deps.apple.read(notice.data.data.signedTransactionInfo);
    if (!payment) return c.json({ error: 'bad_signature' }, HTTP.badRequest);
    await settle(deps, payment);
    return c.json({ received: true });
  } catch {
    // Apple sends it again later.
    deps.logger.error({ msg: 'billing', code: 'apple_notice_failed' });
    return c.json({ error: 'retry' }, HTTP.serverError);
  }
};
