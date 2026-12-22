/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { getIntlLocale, parseDay, today } from "@/components/time-tracking/helper";

const DAY = 24 * 60 * 60 * 1000;

/** Whole calendar days from the first day to the second. Rounding takes care of the change to summer time. */
export const daysBetween = (from: string, to: string) =>
  Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / DAY);

export const daysUntil = (day: string) => daysBetween(today(), day);

/** Dates and "4 days ago" in the reader's language. */
export const useDates = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    const weekday = new Intl.DateTimeFormat(locale, { weekday: "long" });
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    return {
      formatDate: (day: string) => date.format(parseDay(day)),
      formatWeekday: (day: string) => weekday.format(parseDay(day)),
      /** Minutes and hours on the first day, then days. After a month the date says more. */
      formatAgo: (moment: string) => {
        const minutes = Math.round((Date.now() - new Date(moment).getTime()) / 60_000);
        if (minutes < 60) return relative.format(-Math.max(0, minutes), minutes < 1 ? "second" : "minute");
        if (minutes < 24 * 60) return relative.format(-Math.floor(minutes / 60), "hour");
        const days = Math.floor(minutes / (24 * 60));
        return days <= 30 ? relative.format(-days, "day") : date.format(new Date(moment));
      },
    };
  }, [currentLocale]);
};
