/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import type { ComponentType } from "react";
// plane imports
import type { BadgeProps } from "@makeplane/propel/components/badge";
import {
  BookClosedOutline,
  BriefsOutline,
  CalendarOutline,
  CalloutOutline,
  GiftOutline,
  GlobeOutline,
  HomeOutline,
  MoonOutline,
  RocketOutline,
  StarOutline,
} from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type {
  TTimeOffColor,
  TTimeOffDays,
  TTimeOffIcon,
  TTimeOffKindName,
  TTimeOffRequest,
  TTimeOffState,
  TTimeOffUnit,
} from "@plane/types";
// components
import { getIntlLocale, parseDay, toPayloadDate, today } from "@/components/time-tracking/helper";

export const KIND_ICONS: Record<TTimeOffIcon, ComponentType<{ className?: string }>> = {
  globe: GlobeOutline,
  callout: CalloutOutline,
  calendar: CalendarOutline,
  home: HomeOutline,
  gift: GiftOutline,
  moon: MoonOutline,
  book_closed: BookClosedOutline,
  briefs: BriefsOutline,
  rocket: RocketOutline,
  star: StarOutline,
};

/** Text and background that go together, in light and dark. */
export const KIND_COLORS: Record<TTimeOffColor, string> = {
  green: "bg-label-emerald-bg text-label-emerald-text",
  blue: "bg-label-indigo-bg text-label-indigo-text",
  purple: "bg-label-purple-bg text-label-purple-text",
  pink: "bg-label-pink-bg text-label-pink-text",
  orange: "bg-label-orange-bg text-label-orange-text",
  yellow: "bg-label-yellow-bg text-label-yellow-text",
  red: "bg-label-crimson-bg text-label-crimson-text",
  gray: "bg-label-grey-bg text-label-grey-text",
};

export const STATE_BADGES: Record<TTimeOffState, NonNullable<BadgeProps["variant"]>> = {
  waiting: "warning",
  approved: "success",
  sent_back: "orange",
  withdrawn: "neutral",
  cancelled: "neutral",
};

/** People by name as the reader's language orders them, so Émile stands with the E. */
export const sortByName = <T>(items: T[], getName: (item: T) => string, locale: string): T[] => {
  const { compare } = new Intl.Collator(getIntlLocale(locale));
  const sorted = [...items];
  sorted.sort((a, b) => compare(getName(a), getName(b)));
  return sorted;
};

/** The day some days later, or earlier with a minus. */
export const addDays = (day: string, count: number): string => {
  const date = parseDay(day);
  return toPayloadDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + count));
};

const isNotOver = ({ last_day }: TTimeOffRequest) => last_day === null || last_day >= today();

/** Whether it still lies ahead or runs, and counts. */
export const isComingUp = (request: TTimeOffRequest): boolean =>
  (request.state === "waiting" || request.state === "approved") && isNotOver(request);

/** Whether it came back and the person can still do something about those days. */
export const isSentBack = (request: TTimeOffRequest): boolean => request.state === "sent_back" && isNotOver(request);

/** "Holiday", or what the admins called it. */
export const useKindName = () => {
  const { t } = useTranslation();
  return useCallback((kind: TTimeOffKindName) => kind.name || t(`time_off.presets.${kind.preset}`), [t]);
};

/** "4 days", "Half a day" or "6 hours". */
export const useAmount = () => {
  const { t } = useTranslation();
  return useCallback(
    (amount: number, unit: TTimeOffUnit) =>
      unit === "days" && amount === 0.5 ? t("time_off.amount.half_day") : t(`time_off.amount.${unit}`, { amount }),
    [t]
  );
};

/** Days in the reader's language. The year only shows when it's another one. */
export const useDays = () => {
  const { t, currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const short = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
    const long = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" });
    const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
    const getFormat = (day: string) => (day.slice(0, 4) === today().slice(0, 4) ? short : long);
    return {
      /** "Jan 11", or "Jan 11, 2028" in another year. */
      formatDay: (day: string) => getFormat(day).format(parseDay(day)),
      /** "Mon, Jan 11" */
      formatWeekday: (day: string) => weekday.format(parseDay(day)),
      /** "January 2027" */
      formatMonth: (day: string) => month.format(parseDay(day)),
      /** "Jan 4 – 8". Without an end: "Since Jan 4". */
      formatDays: ({ first_day, last_day }: Pick<TTimeOffDays, "first_day" | "last_day">) => {
        if (last_day === null)
          return t("time_off.days.since", { day: getFormat(first_day).format(parseDay(first_day)) });
        const format = getFormat(first_day) === long ? long : getFormat(last_day);
        return format.formatRange(parseDay(first_day), parseDay(last_day));
      },
    };
  }, [currentLocale, t]);
};

/** "The first day is a half day", when there's something to say. */
export const useHalfDays = () => {
  const { t } = useTranslation();
  return useCallback(
    ({ first_day, last_day, first_is_half, last_is_half }: TTimeOffDays): string[] => {
      // One half day already says so in what it takes
      if (first_day === last_day) return [];
      return [
        ...(first_is_half ? [t("time_off.days.first_half")] : []),
        ...(last_is_half ? [t("time_off.days.last_half")] : []),
      ];
    },
    [t]
  );
};
