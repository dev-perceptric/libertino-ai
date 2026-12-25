import { BILLING_PERIODS, type BillingPeriod } from '@libertino/contracts';

// "Get Pro" on the homepage (homepage/page.js) leaves the chosen period here, and the chat opens the Pro window on it.
// It lives in this tab only, so it survives a login on the way.
const KEY = 'libertino.want_pro';

export const wantedPro = (): BillingPeriod | null => BILLING_PERIODS.find((p) => p === sessionStorage.getItem(KEY)) ?? null;
export const clearWantedPro = () => sessionStorage.removeItem(KEY);
