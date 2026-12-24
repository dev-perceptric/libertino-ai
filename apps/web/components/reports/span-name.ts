/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { getIntlLocale, parseDay } from "@/components/time-tracking/helper";

export const isWholeMonth = (first: Date, last: Date): boolean =>
  first.getDate() === 1 &&
  first.getMonth() === last.getMonth() &&
  first.getFullYear() === last.getFullYear() &&
  // The day after the last one starts a month
  new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getDate() === 1;

/** What people call some days: "December 2026" for a whole month, and "Dec 1 – 14, 2026" for the rest. */
export const useSpanName = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
    const days = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
    return (firstDay: string, lastDay: string): string => {
      const [first, last] = [parseDay(firstDay), parseDay(lastDay)];
      if (isWholeMonth(first, last)) return month.format(first);
      return firstDay === lastDay ? days.format(first) : days.formatRange(first, last);
    };
  }, [currentLocale]);
};
