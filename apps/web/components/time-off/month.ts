/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { chunk, groupBy, range, sortBy } from "lodash-es";
// plane imports
import type { TTimeOffAway } from "@plane/types";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";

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

export type TMonthCell = { days: TMonthDay[]; row?: TTimeOffAway };

/**
 * A person's month from left to right: free days one by one, and each time off as one piece.
 * One without an end goes on until today.
 */
export const getCells = (days: TMonthDay[], rows: TTimeOffAway[], now: string): TMonthCell[] => {
  const found = days.map(({ day }) =>
    rows.find(({ first_day, last_day }) => first_day <= day && (last_day ?? now) >= day)
  );
  return days.flatMap((day, index) => {
    const row = found[index];
    if (!row) return [{ days: [day] }];
    if (row === found[index - 1]) return [];
    return [{ days: days.slice(index, found.lastIndexOf(row) + 1), row }];
  });
};

/** The rows of `people`, a list per person, by name. */
export const groupByPerson = (people: TTimeOffAway[]): { person: TTimeOffAway["person"]; rows: TTimeOffAway[] }[] => {
  const groups = Object.values(groupBy(people, ({ person }) => person.id));
  return sortBy(
    groups.flatMap((rows) => (rows[0] ? [{ person: rows[0].person, rows }] : [])),
    ({ person }) => person.name.toLocaleLowerCase()
  );
};
