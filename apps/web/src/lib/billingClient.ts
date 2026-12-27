import type { BillingInfo, BillingPeriod, RedirectResponse } from '@libertino/contracts';

// Talks to the gateway's payment routes. The gateway makes the payment page; the browser only follows its link.

export type PaymentKind = 'card' | 'crypto' | 'manage' | 'studio';

export const PAYMENT_FAILED = "Couldn't open the payment page. Try again in a minute.";

const PATHS: Record<PaymentKind, string> = { card: '/v1/billing/checkout', crypto: '/v1/billing/crypto', manage: '/v1/billing/portal', studio: '/v1/billing/portal?from=studio' };

const gateway = (path: string) => `${process.env.NEXT_PUBLIC_GATEWAY_URL}${path}`;

// The plan and which ways to pay are on. Null when it can't be read; the app then treats the person as free.
export const getBilling = async (accessToken: string): Promise<BillingInfo | null> => {
  try {
    const res = await fetch(gateway('/v1/billing/status'), { headers: { Authorization: `Bearer ${accessToken}` } });
    return res.ok ? ((await res.json()) as BillingInfo) : null;
  } catch {
    return null;
  }
};

// Returns the payment page to go to, or throws PAYMENT_FAILED.
export const openPayment = async (kind: PaymentKind, period: BillingPeriod, accessToken: string): Promise<string> => {
  const res = await fetch(gateway(PATHS[kind]), {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ period }),
  }).catch(() => null);
  const body = res?.ok ? ((await res.json().catch(() => ({}))) as Partial<RedirectResponse>) : {};
  if (!body.url) throw new Error(PAYMENT_FAILED);
  return body.url;
};

export const formatDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
