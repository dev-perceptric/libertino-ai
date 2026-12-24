/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// components
import { addDays, getPeriodOf } from "@/components/budgets/retainer/period-name";

/** YYYY-MM-DD, both days included */
export type TDays = { from: string; to: string };

/** The periods people ask for by name. `own` has its own two days next to it. */
export const PERIODS = [
  "all",
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "this_year",
  "last_year",
  "own",
] as const;
export type TPeriod = (typeof PERIODS)[number];

export const isPeriod = (value: string | null): value is TPeriod => PERIODS.some((period) => period === value);

/** The first and last day of a period. Nothing for all time and for own dates. */
export const getDays = (period: TPeriod, today: string): TDays | undefined => {
  const [which, every] = period.split("_");
  if (every !== "month" && every !== "quarter" && every !== "year") return undefined;
  const current = getPeriodOf(today, every);
  const { starts_on, ends_on } = which === "last" ? getPeriodOf(addDays(current.starts_on, -1), every) : current;
  return { from: starts_on, to: ends_on };
};
