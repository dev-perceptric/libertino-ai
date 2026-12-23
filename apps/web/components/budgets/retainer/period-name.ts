/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TEvery } from "@plane/types";

/** YYYY-MM-DD, both days included */
export type TPeriodDates = { starts_on: string; ends_on: string };

const DAY = 24 * 60 * 60 * 1000;
const MONTHS: Record<TEvery, number> = { week: 0, month: 1, quarter: 3, year: 12 };
const FORMATS: Record<TEvery, Intl.DateTimeFormatOptions> = {
  week: { day: "numeric", month: "short", year: "numeric" },
  month: { month: "long", year: "numeric" },
  quarter: { month: "short", year: "numeric" },
  year: { year: "numeric" },
};

// Days without a time or a place, so summer time can't move one
const read = (day: string) => new Date(`${day}T00:00:00Z`);
const write = (date: Date) => date.toISOString().slice(0, 10);

export const addDays = (day: string, count: number) => write(new Date(read(day).getTime() + count * DAY));

/** The week, month, quarter or year with this day in it. A week starts on Monday, like the ones the server opens. */
export const getPeriodOf = (day: string, every: TEvery): TPeriodDates => {
  const date = read(day);
  const length = MONTHS[every];
  if (!length) {
    const starts_on = addDays(day, -((date.getUTCDay() + 6) % 7));
    return { starts_on, ends_on: addDays(starts_on, 6) };
  }
  const first = Math.floor(date.getUTCMonth() / length) * length;
  return {
    starts_on: write(new Date(Date.UTC(date.getUTCFullYear(), first, 1))),
    ends_on: write(new Date(Date.UTC(date.getUTCFullYear(), first + length, 0))),
  };
};

/** This period and the ones after it. */
export const getPeriodsFrom = (day: string, every: TEvery, count: number) => {
  const periods = [getPeriodOf(day, every)];
  while (periods.length < count) periods.push(getPeriodOf(addDays(periods[periods.length - 1].ends_on, 1), every));
  return periods;
};

/** "June 2026", "Jun 1 – 7, 2026", "Apr – Jun 2026" or "2026". With `thisYear`, that year is left out: "June". */
export const getPeriodName = (period: TPeriodDates, every: TEvery, locale: string, thisYear?: number) => {
  const { year, ...withoutYear } = FORMATS[every];
  const isThisYear = [period.starts_on, period.ends_on].every((day) => read(day).getUTCFullYear() === thisYear);
  const options = isThisYear && every !== "year" ? withoutYear : { ...withoutYear, year };
  const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  return format.formatRange(read(period.starts_on), read(period.ends_on));
};
