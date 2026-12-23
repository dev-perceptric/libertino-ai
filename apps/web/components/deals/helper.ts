/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TDealStage, TDealTotal, TDealValue, TNamedByKey } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { getIntlLocale, today } from "@/components/time-tracking/helper";
// helpers
import { getDigits } from "@/helpers/currency.helper";

type TNamed = Pick<TNamedByKey, "key" | "name">;

type TDealNames = { stage: (stage: TNamed) => string; reason: (reason: TNamed) => string };

/** The names of stages and reasons. The ones that come with the app follow the reader's language. */
export const useDealNames = (): TDealNames => {
  const { t } = useTranslation();
  return useMemo(() => {
    const nameIn =
      (group: string) =>
      ({ key, name }: TNamed): string =>
        name || t(`deals.${group}.${key}`);
    return { stage: nameIn("stages"), reason: nameIn("reasons") };
  }, [t]);
};

/** "$10,000", with cents only when there are some. Deals are talked about in round numbers. */
export const useDealMoney = (): ((amount: string, currency: string) => string) => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (amount, currency) => {
      const number = Number(amount);
      const digits = Number.isInteger(number) ? 0 : getDigits(currency);
      return new Intl.NumberFormat(getIntlLocale(currentLocale), {
        style: "currency",
        currency,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(number);
    },
    [currentLocale]
  );
};

/** One amount per currency, the way the server ordered them. */
export const useTotalsText = (): ((totals: TDealTotal[]) => string) => {
  const formatMoney = useDealMoney();
  return useCallback(
    (totals) => totals.map(({ amount, currency }) => formatMoney(amount, currency)).join(" + "),
    [formatMoney]
  );
};

type TValueTexts = {
  /** "$3,000 a month", for a card or a cell. Empty without a value */
  short: (value: TDealValue) => string;
  /** "$3,000 a month, $36,000 in total", for the page of the deal */
  full: (value: TDealValue) => string;
};

export const useValueTexts = (): TValueTexts => {
  const { t } = useTranslation();
  const formatMoney = useDealMoney();
  return useMemo(() => {
    const write = (value: TDealValue, isFull: boolean): string => {
      const { amount, total, currency, kind, has_open_hours, value_comes_from } = value;
      if (amount === null) return has_open_hours ? t("deals.value.only_hours") : "";
      const money = formatMoney(amount, currency);
      const getRetainer = (): string => {
        if (!isFull) return t("deals.value.a_month", { amount: money });
        return total === null
          ? t("deals.value.a_month_open", { amount: money })
          : t("deals.value.a_month_total", { amount: money, total: formatMoney(total, currency) });
      };
      const base = kind === "retainer" ? getRetainer() : money;
      const text = isFull && value_comes_from === "rough" ? t("deals.value.rough", { value: base }) : base;
      return has_open_hours
        ? t(isFull ? "deals.value.plus_hours" : "deals.value.plus_hours_short", { value: text })
        : text;
    };
    return { short: (value) => write(value, false), full: (value) => write(value, true) };
  }, [t, formatMoney]);
};

/** "Dec 15", with the year only when it's another one. */
export const useShortDay = (): ((day: string) => string) => {
  const formatDay = useDay();
  return useCallback((day) => formatDay(day, day.slice(0, 4) === today().slice(0, 4)), [formatDay]);
};

export const isOpenStage = ({ kind }: Pick<TDealStage, "kind">): boolean => kind === "open";
