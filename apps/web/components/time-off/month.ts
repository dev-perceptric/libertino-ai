/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { chunk, groupBy, isEqual, orderBy, range } from "lodash-es";
// plane imports
import type { TTimeOffAway } from "@plane/types";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// local imports
import { sortByName } from "./helper";

export type TMonthDay = { day: string; isWeekend: boolean };

const WEEKEND = new Set([0, 6]);
const DAYS_A_WEEK = 7;

/** The first day of the month that's some months away from this one. */
export const getMonth = (day: string, step = 0): string => {
  const date = parseDay(day);
  return toPayloadDate(new Date(date.getFullYear(), date.getMonth() + step, 1));
};

/** Every day of the month that starts on `first`. */
export const getMonthDays = (first: string): TMonthDay[] => {
  const start = parseDay(first);
  const length = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  return range(length).map((index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), index + 1);
    return { day: toPayloadDate(date), isWeekend: WEEKEND.has(date.getDay()) };
  });
};

/** The same days in weeks, as they start for the reader. */
export const getWeeks = (days: TMonthDay[], weekStartsOn: number): string[][] => {
  const names = days.map(({ day }) => day);
  const daysBefore = names[0] ? (parseDay(names[0]).getDay() - weekStartsOn + DAYS_A_WEEK) % DAYS_A_WEEK : 0;
  const firstWeek = DAYS_A_WEEK - daysBefore;
  return [names.slice(0, firstWeek), ...chunk(names.slice(firstWeek), DAYS_A_WEEK)];
};

export type TMonthCell = { days: TMonthDay[]; rows: TTimeOffAway[] };

const isHalfOn = (row: TTimeOffAway, day: string) =>
  (row.first_is_half && row.first_day === day) || (row.last_is_half && row.last_day === day);

/**
 * What to show on a day. Time off comes before working somewhere else, and what began last before the sick days
 * around it. Half a day off leaves room for the next one.
 */
const getRowsOn = (day: string, ordered: TTimeOffAway[], now: string): TTimeOffAway[] => {
  const onDay = ordered.filter(({ first_day, last_day }) => first_day <= day && (last_day ?? now) >= day);
  const whole = onDay.findIndex((row) => !isHalfOn(row, day));
  return whole === -1 ? onDay : onDay.slice(0, whole + 1);
};

/**
 * A person's month from left to right: free days one by one, and days with the same time off as one piece.
 * One without an end goes on until today.
 */
export const getCells = (days: TMonthDay[], rows: TTimeOffAway[], now: string): TMonthCell[] => {
  const ordered = orderBy(rows, ["away", "first_day"], ["desc", "desc"]);
  const found = days.map(({ day }) => getRowsOn(day, ordered, now));
  const isSame = (index: number) => isEqual(found[index], found[index - 1]);
  return days.flatMap((day, index) => {
    const onDay = found[index] ?? [];
    if (onDay.length === 0) return [{ days: [day], rows: [] }];
    if (isSame(index)) return [];
    const length = range(index + 1, days.length + 1).find((next) => !isSame(next)) ?? days.length;
    return [{ days: days.slice(index, length), rows: onDay }];
  });
};

/** The rows of `people`, a list per person, by name. */
export const groupByPerson = (
  people: TTimeOffAway[],
  locale: string
): { person: TTimeOffAway["person"]; rows: TTimeOffAway[] }[] => {
  const groups = Object.values(groupBy(people, ({ person }) => person.id));
  return sortByName(
    groups.flatMap((rows) => (rows[0] ? [{ person: rows[0].person, rows }] : [])),
    ({ person }) => person.name,
    locale
  );
};
