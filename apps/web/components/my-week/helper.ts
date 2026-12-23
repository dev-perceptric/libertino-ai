/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useSyncExternalStore } from "react";
import { addDays } from "date-fns";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek, TWeekCell, TWeekRow, TWeekWork } from "@plane/types";
// components
import { getIntlLocale, parseDay, toPayloadDate, today, useLockWords } from "@/components/time-tracking/helper";

/** A row of the week. One that was just added has no hours yet. */
export type TShownRow = TWeekWork & { cells: TWeekRow["cells"]; canOpen: boolean };

/** Everything in a week that was sent back. */
export const getSentBack = (rows: readonly TShownRow[]) =>
  rows.flatMap((row) =>
    Object.entries(row.cells).flatMap(([date, { entries }]) =>
      entries.filter(({ approval }) => approval === "sent_back").map((entry) => ({ row, date, entry }))
    )
  );

/** Where a cell is: what it's for, on which day. */
export type TCellPlace = { row: TShownRow; date: string };

export const getCellKey = ({ row, date }: TCellPlace) => `${row.key}|${date}`;

export const getCell = ({ row, date }: TCellPlace): TWeekCell | undefined => row.cells[date];

export const addToDay = (day: string, days: number) => toPayloadDate(addDays(parseDay(day), days));

/** The key the server gives a row, so a new one and its first hours are the same row. */
export const getWorkKey = (work: Omit<TWeekWork, "key">) =>
  `${work.project_id}:${work.issue_id ?? work.work_item}:${work.service_id ?? ""}`;

/** What a row is called: its work item, or the note when all its hours say the same. */
export const useRowName = () => {
  const { t } = useTranslation();
  return (row: TShownRow): string => {
    if (row.work_item) return row.work_item;
    const notes = new Set(Object.values(row.cells).flatMap(({ entries }) => entries.map(({ note }) => note)));
    const [note] = notes;
    return notes.size === 1 && note ? note : t("time_weeks.work.no_item");
  };
};

/** Days of a week in the reader's language. */
export const useWeekDates = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const short = new Intl.DateTimeFormat(locale, { weekday: "short" });
    const number = new Intl.DateTimeFormat(locale, { day: "numeric" });
    const long = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric" });
    const range = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" });
    return {
      /** "Mon" */
      formatShort: (day: string) => short.format(parseDay(day)),
      /** "21" */
      formatNumber: (day: string) => number.format(parseDay(day)),
      /** "Monday, December 21" */
      formatLong: (day: string) => long.format(parseDay(day)),
      /** "December 14 – 20" */
      formatRange: (first: string, last: string) => range.formatRange(parseDay(first), parseDay(last)),
    };
  }, [currentLocale]);
};

/** Names the way people list them: "Tess Hill or Marco Reyes". */
export const useAnyOf = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const list = new Intl.ListFormat(getIntlLocale(currentLocale), { type: "disjunction" });
    return (names: readonly string[]) => list.format(names);
  }, [currentLocale]);
};

/** Why nobody can type in a cell. Undefined when they can. */
export const useLockText = (week: TTimeWeek) => {
  const { t } = useTranslation();
  const getLockWords = useLockWords();
  return (place: TCellPlace): string | undefined => {
    const entries = getCell(place)?.entries ?? [];
    if (entries.length > 1) return undefined;
    const [entry] = entries;
    if (entry?.locked) {
      const { text, opens } = getLockWords(entry.locked);
      return `${text} ${opens}`;
    }
    if (entry ? !entry.can_edit : !week.can_edit || !place.row.canOpen) return t("time_weeks.week.not_yours");
    // Its work item was deleted, so nothing new can go on it
    if (!entry && place.row.work_item && !place.row.issue_id) return t("time_weeks.week.item_deleted");
    if (!entry && place.date > today()) return t("time_weeks.week.not_yet");
    return undefined;
  };
};

const PHONE = "(max-width: 767px)";

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** A phone has room for one day at a time. */
export const useIsPhone = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false
  );
