/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRepeatRule, TRepeatSchedule } from "@plane/types";
// components
import { getIntlLocale, parseDay, today } from "@/components/time-tracking/helper";

type TTranslate = ReturnType<typeof useTranslation>["t"];

/** The server counts months without a 31st to their end. */
export const LAST_DAY = 31;

// A leap year that starts on a Monday, so every day of the year exists and day 1 + n is weekday n
const SAMPLE_YEAR = 2024;

/** Monday is 0. */
export const getWeekdayName = (weekday: number, locale: string, style: "long" | "short"): string =>
  new Intl.DateTimeFormat(getIntlLocale(locale), { weekday: style }).format(new Date(SAMPLE_YEAR, 0, 1 + weekday));

/**
 * A rhythm in words, such as "Every 2 weeks on Monday and Thursday".
 * `anyDate` is one of its dates. It says which month a yearly one is in.
 */
export const describeRule = (
  schedule: TRepeatSchedule,
  anyDate: string | null,
  t: TTranslate,
  locale: string
): string => {
  const { unit, every, weekdays, month_day: monthDay } = schedule;
  const intlLocale = getIntlLocale(locale);
  const month = parseDay(anyDate ?? today()).getMonth();
  const isLastDay = monthDay === LAST_DAY;
  const sentences: Readonly<Record<TRepeatSchedule["unit"], () => string>> = {
    day: () => t("repeating_work.rule.day", { every }),
    week: () =>
      t("repeating_work.rule.week", {
        every,
        days: new Intl.ListFormat(intlLocale, { type: "conjunction" }).format(
          weekdays.map((weekday) => getWeekdayName(weekday, locale, "long"))
        ),
      }),
    month: () =>
      t(isLastDay ? "repeating_work.rule.month_last" : "repeating_work.rule.month", { every, day: monthDay }),
    year: () =>
      isLastDay
        ? t("repeating_work.rule.year_last", {
            every,
            month: new Intl.DateTimeFormat(intlLocale, { month: "long" }).format(new Date(SAMPLE_YEAR, month, 1)),
          })
        : t("repeating_work.rule.year", {
            every,
            date: new Intl.DateTimeFormat(intlLocale, { month: "long", day: "numeric" }).format(
              new Date(SAMPLE_YEAR, month, monthDay ?? 1)
            ),
          }),
  };
  return sentences[unit]();
};

type TRuleTexts = {
  formatDay: (day: string) => string;
  describe: (rule: TRepeatRule) => string;
  /** What happens next, or why nothing does. */
  getStatus: (rule: TRepeatRule) => string;
};

export const useRuleTexts = (): TRuleTexts => {
  const { t, currentLocale } = useTranslation();

  return useMemo(() => {
    const date = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { dateStyle: "medium" });
    const formatDay = (day: string): string => date.format(parseDay(day));

    const getRunningStatus = ({ next_date: nextDate, waits_for_last: waitsForLast }: TRepeatRule): string => {
      if (nextDate && nextDate < today())
        return t(waitsForLast ? "repeating_work.state.waiting" : "repeating_work.state.late");
      return t("repeating_work.state.next", { date: formatDay(nextDate ?? today()) });
    };

    const statuses: Readonly<Record<TRepeatRule["state"], (rule: TRepeatRule) => string>> = {
      running: getRunningStatus,
      paused: () => t("repeating_work.state.paused"),
      ended: (rule) => t("repeating_work.state.ended", { date: formatDay(rule.ends_on ?? today()) }),
      stopped: () => t("repeating_work.state.stopped"),
    };

    return {
      formatDay,
      describe: (rule) => describeRule(rule, rule.next_date ?? rule.last?.date ?? rule.ends_on, t, currentLocale),
      getStatus: (rule) => statuses[rule.state](rule),
    };
  }, [t, currentLocale]);
};
