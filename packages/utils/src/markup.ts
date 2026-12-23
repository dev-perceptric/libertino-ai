/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const PERCENT = 100;

/** What a client pays for something that was bought for them. The server counts the same way, and has the last word. */
export const addMarkup = (amount: number, percent: number, digits: number): number => {
  const units = 10 ** digits;
  // Whole cents and whole hundredths of a percent, so nothing gets lost in between
  const cents = Math.round(amount * units) * Math.round((PERCENT + percent) * PERCENT);
  return Math.round(cents / PERCENT ** 2) / units;
};
