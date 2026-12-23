/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** What most people pick from. */
export const USUAL_DAYS = [7, 14, 30];

export const MAX_DAYS = 365;

// A whole number of up to three digits: "14" matches, "2.5" and "-1" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B1%2C3%7D%24&flags=gm&testString=14%0A2.5%0A-1
const WHOLE_NUMBER = /^\d{1,3}$/;

/** The days someone typed, or `undefined` when it isn't a number we take. */
export const readDays = (typed: string): number | undefined => {
  const text = typed.trim();
  return WHOLE_NUMBER.test(text) && Number(text) <= MAX_DAYS ? Number(text) : undefined;
};
