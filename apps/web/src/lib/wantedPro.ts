import { BILLING_PERIODS, type BillingPeriod } from '@libertino/contracts';

// "Get Pro" on the homepage (homepage/page.js) opens the chat with ?pro=<period>, and the chat opens the Pro window on it.
// The choice waits in this tab, so it survives a login on the way.
const KEY = 'libertino.want_pro';
const PARAM = 'pro';
const asPeriod = (value: string | null): BillingPeriod | null => BILLING_PERIODS.find((p) => p === value) ?? null;

export const keepWantedPro = () => {
  const period = asPeriod(new URLSearchParams(location.search).get(PARAM));
  if (!period) return;
  sessionStorage.setItem(KEY, period);
  history.replaceState(null, '', location.pathname);
};
export const wantedPro = (): BillingPeriod | null => asPeriod(sessionStorage.getItem(KEY));
export const clearWantedPro = () => sessionStorage.removeItem(KEY);
