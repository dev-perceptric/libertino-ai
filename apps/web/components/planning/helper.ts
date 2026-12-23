/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlan, TPlanLength, TPlanProject } from "@plane/types";
import { addDays } from "@plane/utils";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

export const DAYS_IN_WEEK = 7;
const LONG_HOURS = 100;
export const MINUTES_IN_HOUR = 60;

export const TWO_WEEKS = 14;
export const SIX_WEEKS = 42;
export const SIX_MONTHS = 182;

/** How far Earlier and Later go, so that you still see some of where you were. */
export const STEPS: Readonly<Record<TPlanLength, number>> = {
  [TWO_WEEKS]: DAYS_IN_WEEK,
  [SIX_WEEKS]: 2 * DAYS_IN_WEEK,
  [SIX_MONTHS]: 4 * DAYS_IN_WEEK,
};

// The board places its bars by these heights. Without a zoom, `pl-row` and the like can't change them
export const LANE_HEIGHT = 24;
export const STRIP_HEIGHTS: Readonly<Record<TPlanLength, number>> = {
  [TWO_WEEKS]: 26,
  [SIX_WEEKS]: 40,
  [SIX_MONTHS]: 38,
};
export const HEADER_HEIGHT = 56;

/** Where the keyboard is on the board. */
export const ACTIVE = "ring-accent-strong ring-inset group-focus-visible/board:ring-2";

export const NAME_WIDTH = 240;

/** The narrowest a day or, in six months, a week gets before the board scrolls sideways. */
export const MIN_COLUMN_WIDTHS: Readonly<Record<TPlanLength, number>> = {
  [TWO_WEEKS]: 54,
  [SIX_WEEKS]: 28,
  [SIX_MONTHS]: 44,
};

/**
 * Diagonal lines: for days off in the color of borders, for maybe-bookings in the color of their project. Text on top of
 * those is `text-primary`, because the project's own color is too hard to read there.
 */
export const HATCHED = "bg-[repeating-linear-gradient(135deg,var(--border-subtle)_0_1px,transparent_1px_6px)]";
export const STRIPED =
  "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,currentColor_22%,transparent)_0_4px,transparent_4px_8px)]";

/** A line of a list with a maybe-booking on it. */
export const MAYBE_LINE = `${STRIPED} *:text-primary`;

/** Work that a filter leaves out: lighter than the rest, with text that still reads well. */
export const FADED = "border-subtle bg-layer-1 text-tertiary";

const PROJECT_COLORS = [
  "border-label-indigo-icon bg-label-indigo-bg text-label-indigo-text",
  "border-label-emerald-icon bg-label-emerald-bg text-label-emerald-text",
  "border-label-orange-icon bg-label-orange-bg text-label-orange-text",
  "border-label-pink-icon bg-label-pink-bg text-label-pink-text",
  "border-label-purple-icon bg-label-purple-bg text-label-purple-text",
  "border-label-yellow-icon bg-label-yellow-bg text-label-yellow-text",
  "border-label-crimson-icon bg-label-crimson-bg text-label-crimson-text",
] as const;

/** Bars of the same project look the same everywhere, whatever else is on screen. */
export const getProjectColor = (projectId: string): string => {
  const code = [...projectId].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 0);
  return PROJECT_COLORS[code % PROJECT_COLORS.length] ?? PROJECT_COLORS[0];
};

/** Placeholders are saved with a color of their own. The first is the server's default. */
export const PLACEHOLDER_COLORS = [
  "#6b7280",
  "#4f46e5",
  "#0d9488",
  "#16a34a",
  "#ca8a04",
  "#ea580c",
  "#db2777",
] as const;

const atNoon = (day: string) => new Date(`${day}T12:00:00Z`);

/** Days and hours as the board writes them: short, and in the reader's language. */
export const usePlanText = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const format = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
    const short = format({ month: "short", day: "numeric" });
    const long = format({ weekday: "long", month: "long", day: "numeric" });
    const withYear = format({ month: "short", day: "numeric", year: "numeric" });
    const weekday = format({ weekday: "short" });
    const letter = format({ weekday: "narrow" });
    const month = format({ month: "long", year: "numeric" });
    const hours = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const percent = new Intl.NumberFormat(locale, { style: "percent" });
    return {
      /** "Jan 4" */
      formatDay: (day: string) => short.format(atNoon(day)),
      /** "Monday, January 4" */
      formatLongDay: (day: string) => long.format(atNoon(day)),
      formatWeekday: (day: string) => weekday.format(atNoon(day)),
      formatLetter: (day: string) => letter.format(atNoon(day)),
      formatMonth: (day: string) => month.format(atNoon(day)),
      /** "Jan 4 – 8" */
      formatRange: (first: string, last: string) =>
        first === last ? short.format(atNoon(first)) : short.formatRange(atNoon(first), atNoon(last)),
      formatRangeWithYear: (first: string, last: string) => withYear.formatRange(atNoon(first), atNoon(last)),
      /** 90 minutes are "1.5" */
      formatHours: (minutes: number) => {
        const amount = minutes / MINUTES_IN_HOUR;
        // A cell has room for four signs. The exact hours are in the details
        return hours.format(amount >= LONG_HOURS ? Math.round(amount) : amount);
      },
      /** 0.55 is "55%" */
      formatPercent: (part: number) => percent.format(part),
    };
  }, [currentLocale]);
};

export type TPlanText = ReturnType<typeof usePlanText>;

/** The days of the plan, the first one of each week, and the first one of each month. */
export const getPlanDays = (first: string, days: number): string[] =>
  Array.from({ length: days }, (_, place) => addDays(first, place));

/** The person or the placeholder of a booking. */
export const getRowId = (booking: Pick<TBooking, "user_id" | "placeholder_id">): string =>
  booking.user_id ?? booking.placeholder_id ?? "";

export const isPlaceholder = (plan: TPlan, id: string): boolean => plan.placeholders.some((row) => row.id === id);

export const findRow = (plan: TPlan, id: string) =>
  plan.people.find((row) => row.id === id) ?? plan.placeholders.find((row) => row.id === id);

/** How the server wants to hear who a booking is for. */
export const toBooked = (plan: TPlan, id: string) =>
  isPlaceholder(plan, id) ? { placeholder_id: id } : { user_id: id };

/** Where the reader can book this person. Some people can only book themselves. */
export const getBookableProjects = (
  plan: TPlan,
  ids: readonly string[],
  readerId: string | undefined
): TPlanProject[] =>
  plan.projects.filter(
    (project) => project.can_book && project.is_open && (!project.only_self || ids.every((id) => id === readerId))
  );
