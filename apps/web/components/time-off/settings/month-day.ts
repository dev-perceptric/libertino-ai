/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { range } from "lodash-es";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { getIntlLocale, parseDay, today } from "@/components/time-tracking/helper";
// local imports
import { addDays } from "../helper";

/** Any year without February 29, because that isn't a day of every year. */
const SOME_YEAR = 2001;
const MONTHS = 12;

const pad = (value: number) => String(value).padStart(2, "0");

export const toMonthDay = (month: number, day: number): string => `${pad(month)}-${pad(day)}`;

export const splitMonthDay = (monthDay: string): { month: number; day: number } => ({
  month: Number(monthDay.slice(0, 2)),
  day: Number(monthDay.slice(3)),
});

export const daysIn = (month: number): number => new Date(SOME_YEAR, month, 0).getDate();

/** The day before the year starts again, so many months later. "01-01" and 3 give "03-31". */
export const getEndAfter = (yearStarts: string, months: number): string => {
  const { month, day } = splitMonthDay(yearStarts);
  const date = new Date(SOME_YEAR, month - 1 + months, day - 1);
  return toMonthDay(date.getMonth() + 1, date.getDate());
};

/** Where the running year ends when the next one starts on `yearStarts`. */
export const getYearEnd = (yearStarts: string): string => {
  const now = today();
  const thisYear = parseDay(now).getFullYear();
  const next = `${thisYear}-${yearStarts}`;
  return addDays(next > now ? next : `${thisYear + 1}-${yearStarts}`, -1);
};

/** Days without a year in the reader's language, such as "March 31". */
export const useMonthDays = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const full = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" });
    const month = new Intl.DateTimeFormat(locale, { month: "long" });
    return {
      formatMonthDay: (monthDay: string) => full.format(parseDay(`${SOME_YEAR}-${monthDay}`)),
      months: range(1, MONTHS + 1).map((value) => ({
        value: String(value),
        label: month.format(new Date(SOME_YEAR, value - 1, 1)),
      })),
    };
  }, [currentLocale]);
};
