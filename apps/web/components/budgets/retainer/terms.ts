/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBudget, TBudgetDetail, TBudgetLine, TBudgetLinePayload, TRetainerMonth } from "@plane/types";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// local imports
import type { TPeriodDates } from "./period-name";
import { addDays, getPeriodOf } from "./period-name";

/** What a line can agree on for each month on its own. The same list as TERMS in apps/api/plane/utils/budget_periods.py */
const TERMS = ["quantity", "price", "discount", "unused", "unused_lasts", "extra"] as const;

export type TFeeChange = { before: string; after: string };

export const hasTerms = (change: Partial<TBudgetLinePayload>) => TERMS.some((name) => name in change);

type TMonthsToChange = {
  current: TPeriodDates;
  /** The first day of the next month. Nothing when it's paused until someone resumes it */
  next?: string;
  /** There's no month after this one. */
  isLast: boolean;
};

/** The months a change can start in. Nothing before the first month begins, because then it counts from the start. */
export const getMonthsToChange = (budget: TBudgetDetail, today: string): TMonthsToChange | undefined => {
  const { every, starts_on, ends_on, paused_from, paused_until } = budget;
  if (!every || !starts_on || starts_on > today) return undefined;
  const isPaused = (day: string) =>
    Boolean(paused_from && day >= paused_from && (!paused_until || day <= paused_until));
  if (isPaused(today)) return undefined;
  const period = getPeriodOf(today, every);
  const after = addDays(period.ends_on, 1);
  // A pause ends with the last day of a month
  const next = isPaused(after) ? (paused_until ? addDays(paused_until, 1) : undefined) : after;
  return {
    current: { ...period, starts_on: starts_on > period.starts_on ? starts_on : period.starts_on },
    next,
    isLast: Boolean(ends_on && (next ?? after) > ends_on),
  };
};

/** What a line's fee for this month becomes. Nothing when only the server can tell, or when it stays the same. */
export const getFeeChange = (
  budget: TBudgetDetail,
  line: TBudgetLine,
  change: Partial<TBudgetLinePayload>
): TFeeChange | undefined => {
  // A closed line that comes back had no fee
  const before = line.month?.fee ?? (change.is_closed === false ? (0).toFixed(getDigits(budget.currency)) : undefined);
  const isByDay = budget.is_first_by_day && budget.period?.starts_on === budget.starts_on;
  if (!budget.period?.is_current || before === undefined || line.billing === "not_billed" || isByDay) return undefined;
  const { quantity, price, discount } = { ...line, ...change };
  const amount = Number(quantity) * Number(price ?? line.client_price ?? 0) * (1 - Number(discount ?? 0) / 100);
  const after = amount.toFixed(getDigits(budget.currency));
  return after === before ? undefined : { before, after };
};

/** What says whether a retainer runs. */
export type TRunning = Pick<TBudget, "every" | "state" | "starts_on" | "ends_on" | "paused_from" | "paused_until">;

export type TRetainerState = { kind: "no_start" | "paused" } | { kind: "starts" | "paused_until"; date: string };

/** Why no month is running today. Nothing when one is, or when it's over. */
export const getRetainerState = (budget: TRunning, today: string): TRetainerState | undefined => {
  const { every, starts_on, ends_on, paused_from, paused_until, state } = budget;
  if (!every || state !== "active" || (ends_on && ends_on < today)) return undefined;
  if (!starts_on) return { kind: "no_start" };
  if (starts_on > today) return { kind: "starts", date: starts_on };
  if (!paused_from || paused_from > today || (paused_until && paused_until < today)) return undefined;
  return paused_until ? { kind: "paused_until", date: addDays(paused_until, 1) } : { kind: "paused" };
};

/** Whether a retainer is paused today, so nothing that's left of its last month counts anymore. */
export const isPausedOn = (budget: TRunning, today: string) =>
  ["paused", "paused_until"].includes(getRetainerState(budget, today)?.kind ?? "");

/** Whether there's anything to draw. A retainer with only fixed prices has no hours. */
export const hasHours = (periods: Pick<TRetainerMonth, "used_minutes" | "available_minutes">[]) =>
  periods.some(({ used_minutes, available_minutes }) => used_minutes > 0 || (available_minutes ?? 0) > 0);

/** The month that's shown is over, and a later one began. In a pause, the last one shows what goes on after it. */
export const isMonthOver = ({ period, periods }: Pick<TBudgetDetail, "period" | "periods">, today: string) =>
  Boolean(
    period &&
    period.ends_on < today &&
    periods.some(({ starts_on }) => starts_on > period.ends_on && starts_on <= today)
  );
