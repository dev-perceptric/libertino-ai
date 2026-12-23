/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// The same list as NO_CENTS in apps/api/plane/utils/budget.py, and a test there compares them. Browsers have their own
// idea of this for some currencies, such as three digits for KWD, and then amounts would look different from the sums
const NO_CENTS = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "UYI",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

/** How many digits an amount in this currency has after the point. */
export const getDigits = (currency: string) => (NO_CENTS.has(currency) ? 0 : 2);

/** "$1,080.00", with as many digits as the server counts with. */
export const formatCurrency = (amount: string | number, currency: string, locale: string) => {
  const digits = getDigits(currency);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number(amount));
};
