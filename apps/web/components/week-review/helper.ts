/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TReviewEntry, TWeekMark, TWeekReview } from "@plane/types";

export const getAnchorId = (entryId: string) => `week-entry-${entryId}`;
export const getDayId = (day: string) => `week-day-${day}`;

export const getEntries = (week: TWeekReview): TReviewEntry[] => week.days.flatMap(({ entries }) => entries);

/** Where a mark is on the page: its day, or the first entry that has it. */
export const getMarkTarget = (week: TWeekReview, mark: TWeekMark): string | undefined => {
  if (mark.key === "long_day") return getDayId(mark.date);
  const entry = getEntries(week).find(({ marks }) => marks.includes(mark.key));
  return entry && getAnchorId(entry.id);
};

/** What an approver compares: everything that says how much time went where. */
export type TOldEntry = Pick<
  TReviewEntry,
  "date" | "minutes" | "billable_minutes" | "note" | "work_item" | "line_name"
>;

/** How the entries were the last time someone saw this week. Empty for the ones that are new since. */
export type TSeen = ReadonlyMap<string, TOldEntry>;

export const getSeen = (week: TWeekReview): TSeen => new Map(getEntries(week).map((entry) => [entry.id, entry]));

const COMPARED = [
  "date",
  "minutes",
  "billable_minutes",
  "note",
  "work_item",
  "line_name",
] as const satisfies readonly (keyof TOldEntry)[];

/** What's different from before. */
export const getDifferences = (entry: TReviewEntry, old: TOldEntry | null | undefined) =>
  old ? COMPARED.filter((key) => (old[key] ?? "") !== (entry[key] ?? "")) : [];
