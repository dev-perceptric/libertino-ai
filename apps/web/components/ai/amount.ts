/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** "1,000" and "1.000" are a thousand to some readers and one to others. "0.075" can only be one thing. */
const TWO_WAYS = /^([1-9]\d{0,2})([.,])(\d{3})$/;

/** Groups of three, all with the same mark: "1,000,000", "1.000,50" or "1 000". */
const GROUPED =
  /^[1-9]\d{0,2}(?:(,)\d{3}(?:,\d{3})*(?:\.\d+)?|(\.)\d{3}(?:\.\d{3})*(?:,\d+)?|([\s'\u2019])\d{3}(?:\3\d{3})*(?:[.,]\d+)?)$/;

const PLAIN = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

/** Both amounts someone can mean, each written in a way that's clear. */
export const twoReadings = (value: string): { large: string; small: string } | undefined => {
  const [, whole, mark, rest] = TWO_WAYS.exec(value.trim()) ?? [];
  if (!whole || !mark || !rest) return undefined;
  return { large: `${whole}${rest}`, small: Number(rest) ? `${whole}${mark}${rest}0` : whole };
};

/** An amount, whatever marks someone writes numbers with. Nothing when it isn't one, or can mean two. */
export const parseAmount = (value: string): number | undefined => {
  const text = value.trim();
  if (twoReadings(text)) return undefined;
  const [isGrouped, ...marks] = GROUPED.exec(text) ?? [];
  if (isGrouped) {
    const mark = marks.find(Boolean) ?? "";
    return Number(text.replaceAll(mark, "").replace(",", "."));
  }
  return PLAIN.test(text) ? Number(text.replace(",", ".")) : undefined;
};

/** "2.5" for "2.5000". Three decimals get a fourth, so the amount can be read back. */
export const showAmount = (value: string | null): string => {
  if (value === null) return "";
  const text = String(Number(value));
  return twoReadings(text)?.small ?? text;
};
