/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const MAX_PERCENT = 100;

// Spaces and percent signs around the number: "21 %" becomes "21", "21" stays
// https://regex101.com/?flavor=javascript&regex=%5B%5Cs%25%5D&flags=g&testString=21%20%25%0A21
const AROUND = /[\s%]/g;

// A percentage with up to three decimals, after a point or a comma: "21", "7.5" and "8,875" match, "1,000.5" and "-1" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B1%2C3%7D%28%5B.%2C%5D%5Cd%7B1%2C3%7D%29%3F%24&flags=gm&testString=21%0A7.5%0A8%2C875%0A1%2C000.5%0A-1
const PERCENT = /^\d{1,3}([.,]\d{1,3})?$/;

/** The percentage someone typed, as text for the server, or `undefined` when it isn't one. */
export const readPercent = (typed: string): string | undefined => {
  const text = typed.replace(AROUND, "");
  if (!PERCENT.test(text)) return undefined;
  const percent = text.replace(",", ".");
  return Number(percent) <= MAX_PERCENT ? percent : undefined;
};
