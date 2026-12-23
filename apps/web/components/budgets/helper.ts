/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetHours } from "@plane/types";
// components
import { getIntlLocale, parseDay, useDuration } from "@/components/time-tracking/helper";
// local imports
import { getSeparators, readNumber } from "./numbers";

/** Amounts in the reader's language, such as "$1,080.00". */
export const useMoney = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (amount: string | number, currency: string) =>
      new Intl.NumberFormat(getIntlLocale(currentLocale), { style: "currency", currency }).format(Number(amount)),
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

/** How many digits an amount in this currency has after the point. */
export const getDigits = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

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
