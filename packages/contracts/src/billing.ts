// Pro pricing and the billing API's shapes, shared by the gateway and the web app.

export const BILLING_PERIODS = ['month', 'year'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

export const PRO_PRICE_CENTS: Record<BillingPeriod, number> = { month: 1800, year: 18000 };

// How long one crypto payment keeps Pro on. Crypto does not renew.
export const PREPAID_DAYS: Record<BillingPeriod, number> = { month: 31, year: 366 };

export type BillingSource = 'stripe' | 'nowpayments' | 'manual';

export type BillingStatus = {
  plan: 'free' | 'pro';
  source?: BillingSource;
  // When Pro next renews (card) or ends (crypto, or a cancelled card plan).
  periodEnd?: string;
  renews?: boolean;
};

// What the account menu and the Pro dialog need: the plan, and which ways to pay are switched on.
export type BillingInfo = BillingStatus & { card: boolean; crypto: boolean };

export type CheckoutRequest = { period: BillingPeriod };
export type RedirectResponse = { url: string };
