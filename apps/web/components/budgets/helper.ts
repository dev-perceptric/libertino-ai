/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { sumBy } from "lodash-es";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudget, TBudgetHours, TBudgetLine } from "@plane/types";
// components
import { getIntlLocale, parseDay, useDuration } from "@/components/time-tracking/helper";
// helpers
import { formatCurrency } from "@/helpers/currency.helper";
// local imports
import { getSeparators, readNumber } from "./numbers";

/** Amounts in the reader's language, such as "$1,080.00". */
export const useMoney = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (amount: string | number, currency: string) => formatCurrency(amount, currency, getIntlLocale(currentLocale)),
    [currentLocale]
  );
};

/** Read and write numbers the way the reader does. */
export const useNumbers = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const separators = getSeparators(locale);
    return {
      separators,
      read: (typed: string) => readNumber(typed, separators),
      /** "1200.50" becomes "1,200.50". Without `digits`, zeros at the end are left out. */
      write: (value: string | null | undefined, digits?: number) =>
        value
          ? new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(
              Number(value)
            )
          : "",
      /** For editing: no thousands marks, so nothing jumps while typing. */
      edit: (value: string | null | undefined) =>
        value
          ? new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 2 }).format(Number(value))
          : "",
    };
  }, [currentLocale]);
};

type TIncluded = Pick<TBudget, "included_minutes" | "included_left_minutes">;
type TBarMinutes = Pick<TBudget, "used_of_planned_minutes" | "over_minutes" | "left_minutes">;

type TNamedLine = { name: string; budget_id: string; budget_name: string; budget_number: string };

/** The name of a line's budget, with its number when another one looks just the same: "Website #12". */
export const getBudgetLabel = <T extends TNamedLine>(line: T, lines: T[]) =>
  lines.some(
    ({ name, budget_id, budget_name }) =>
      name === line.name && budget_name === line.budget_name && budget_id !== line.budget_id
  )
    ? `${line.budget_name} · ${line.budget_number}`
    : line.budget_name;

/** A day in the reader's language, such as "Mar 14, 2027". */
export const useDay = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (day: string, isShort = false) =>
      new Intl.DateTimeFormat(getIntlLocale(currentLocale), {
        day: "numeric",
        month: "short",
        ...(isShort ? {} : { year: "numeric" }),
      }).format(parseDay(day)),
    [currentLocale]
  );
};

/** "36h left", "3h over", or what's used when there's no number to compare it with. */
export const useHoursLabel = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return useCallback(
    ({ used_minutes: used, left_minutes: left }: Pick<TBudgetHours, "used_minutes" | "left_minutes">) => {
      if (left === null) return t("budgets.left.hours_used", { hours: formatDuration(used) });
      return left < 0
        ? t("budgets.left.hours_over", { hours: formatDuration(-left) })
        : t("budgets.left.hours_left", { hours: formatDuration(left) });
    },
    [t, formatDuration]
  );
};

/** "Not billed: 1h of 3h used". Nothing without such work, or when it's all there is. */
export const useIncludedLabel = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return useCallback(
    ({ included_minutes: planned, included_left_minutes: left }: TIncluded) =>
      planned === null
        ? undefined
        : t("budgets.left.included", { used: formatDuration(planned - (left ?? 0)), total: formatDuration(planned) }),
    [t, formatDuration]
  );
};

/** What fills the bar. Hours that are over only show in it once nothing is left on any line. */
export const getBarMinutes = ({ used_of_planned_minutes, over_minutes, left_minutes }: TBarMinutes) =>
  used_of_planned_minutes + ((left_minutes ?? 0) < 0 ? over_minutes : 0);

/** How many of the hours in the bar still need a yes. Hours on lines without a plan aren't in it. */
export const getWaitingInBar = (lines: Pick<TBudgetLine, "billing" | "planned_minutes" | "waiting_minutes">[]) => {
  const planned = lines.filter(({ planned_minutes }) => planned_minutes !== null);
  const billed = planned.filter(({ billing }) => billing !== "not_billed");
  // Without anything to bill, the team's own hours are what the budget is about
  return sumBy(billed.length > 0 ? billed : planned, "waiting_minutes");
};

/** The same for money. */
export const useMoneyLabel = () => {
  const { t } = useTranslation();
  const formatMoney = useMoney();
  return useCallback(
    ({ used, left }: { used: string; left: string | null }, currency: string) => {
      if (left === null) return t("budgets.left.money_used", { amount: formatMoney(used, currency) });
      return Number(left) < 0
        ? t("budgets.left.money_over", { amount: formatMoney(-Number(left), currency) })
        : t("budgets.left.money_left", { amount: formatMoney(left, currency) });
    },
    [t, formatMoney]
  );
};
