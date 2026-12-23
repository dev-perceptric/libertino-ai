/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { sortBy } from "lodash-es";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { THoursChange, TPersonPattern, TWorkingHours } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { getIntlLocale, today, useDuration } from "@/components/time-tracking/helper";

export const DAYS_IN_WEEK = 7;
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const MINUTES_IN_HOUR = 60;
const HOURS_IN_DAY = 24;
// 1 January 2024 was a Monday
const MONDAY = new Date(2024, 0, 1);

export const sum = (minutes: readonly number[]) => minutes.reduce((total, day) => total + day, 0);

/** One week, or two when every other week is different. */
export const toWeeks = (minutes: readonly number[]): number[][] =>
  minutes.length > DAYS_IN_WEEK
    ? [minutes.slice(0, DAYS_IN_WEEK), minutes.slice(DAYS_IN_WEEK)]
    : [minutes.slice(0, DAYS_IN_WEEK)];

/** People type "7.5" and "7,5". Empty is a day off. Undefined when it isn't between 0 and 24 hours. */
export const parseHours = (text: string): number | undefined => {
  const hours = text.trim() ? Number(text.trim().replace(",", ".")) : 0;
  return hours >= 0 && hours <= HOURS_IN_DAY ? Math.round(hours * MINUTES_IN_HOUR) : undefined;
};

/** Hours that were agreed on and haven't started. The next one first. */
export const getComingHours = (changes: readonly THoursChange[]) =>
  sortBy(
    changes.filter((change) => change.starts_on > today()),
    "starts_on"
  );

type TCalendars = TWorkingHours["calendars"];

/** The calendar someone follows. Without a pick it's the default one. */
export const getCalendar = (calendars: TCalendars, id: string | null | undefined) =>
  calendars.find((calendar) => calendar.id === id) ?? calendars.find((calendar) => calendar.is_default);

/** The name of the calendar that comes with new hours, when it's another one than before. */
export const getNewCalendar = (
  calendars: TCalendars,
  next: TPersonPattern,
  before: Pick<TPersonPattern, "calendar_id"> | undefined
) => {
  const calendar = getCalendar(calendars, next.calendar_id);
  return calendar?.id === getCalendar(calendars, before?.calendar_id)?.id ? undefined : calendar?.name;
};

type TDayGroup = { first: number; last: number; minutes: number };

/** Neighbouring days with the same hours together, without the days off. */
const groupDays = (week: readonly number[]) => {
  const groups: TDayGroup[] = [];
  for (const day of WEEKDAYS) {
    const minutes = week[day] ?? 0;
    const before = groups.at(-1);
    if (minutes > 0 && before?.minutes === minutes && before.last === day - 1) before.last = day;
    else if (minutes > 0) groups.push({ first: day, last: day, minutes });
  }
  return groups;
};

/** Weekdays, hours and weeks in the reader's language. */
export const useHoursText = () => {
  const { t, currentLocale } = useTranslation();
  const { formatDate } = useDates();
  const formatDuration = useDuration();
  const locale = getIntlLocale(currentLocale);

  const names = useMemo(() => {
    const short = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return WEEKDAYS.map((day) =>
      short.format(new Date(MONDAY.getFullYear(), MONDAY.getMonth(), MONDAY.getDate() + day))
    );
  }, [locale]);

  /** What goes into a field: "7.5" or "7,5". */
  const toField = useCallback(
    (minutes: number) =>
      minutes === 0
        ? ""
        : new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(
            minutes / MINUTES_IN_HOUR
          ),
    [locale]
  );

  /** "40h a week", or "Same as everyone" */
  const formatTotal = useCallback(
    ({ minutes }: Pick<TPersonPattern, "minutes">) => {
      if (!minutes) return t("working_hours.same");
      const [first = [], second] = toWeeks(minutes);
      if (!second) return t("working_hours.a_week", { hours: formatDuration(sum(first)) });
      return t("working_hours.in_turn", { first: formatDuration(sum(first)), second: formatDuration(sum(second)) });
    },
    [t, formatDuration]
  );

  /** "Mon to Thu 8h, Fri 4h" */
  const formatWeek = useCallback(
    (week: readonly number[]) => {
      const groups = groupDays(week);
      if (groups.length === 0) return t("working_hours.no_days");
      return new Intl.ListFormat(locale, { type: "unit" }).format(
        groups.map(({ first, last, minutes }) => {
          const days =
            first === last ? names[first] : t("working_hours.days", { first: names[first], last: names[last] });
          return `${days} ${formatDuration(minutes)}`;
        })
      );
    },
    [t, formatDuration, locale, names]
  );

  /** "From Dec 28, 2026: 40h a week, holidays: Estonia". One of the changes, which come newest first. */
  const formatChange = useCallback(
    (change: THoursChange, changes: readonly THoursChange[], calendars: TCalendars) => {
      const calendar = getNewCalendar(calendars, change, changes[changes.indexOf(change) + 1]);
      const hours = formatTotal(change);
      return t("working_hours.starts_later", {
        date: formatDate(change.starts_on),
        hours: calendar ? t("working_hours.hours_and_holidays", { hours, calendar }) : hours,
      });
    },
    [t, formatDate, formatTotal]
  );

  return { weekdays: names, toField, formatTotal, formatWeek, formatChange };
};
