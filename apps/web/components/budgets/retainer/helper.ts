/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudget, TEvery } from "@plane/types";
// components
import { getIntlLocale, parseDay, today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { useDay, useHoursLabel } from "../helper";
import type { TPeriodDates } from "./period-name";
import { getPeriodName as writePeriodName } from "./period-name";

/** What people call a month of a retainer: "June 2026". In a sentence this year is left out: "June". */
export const usePeriodName = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (period: TPeriodDates, every: TEvery | "", isInSentence = false) =>
      writePeriodName(
        period,
        every || "month",
        getIntlLocale(currentLocale),
        isInSentence ? parseDay(today()).getFullYear() : undefined
      ),
    [currentLocale]
  );
};

/** What's left of a budget, and in a retainer in which month: "12h left in July". */
export const useBudgetLabel = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatDay = useDay();
  const getHoursLabel = useHoursLabel();
  const getPeriodName = usePeriodName();
  return useCallback(
    (budget: Pick<TBudget, "every" | "period" | "starts_on" | "used_minutes" | "left_minutes">) => {
      const { every, period, starts_on, used_minutes, left_minutes } = budget;
      if (!every) return getHoursLabel(budget);
      if (!period) return starts_on ? t("retainers.state.starts", { date: formatDay(starts_on) }) : "–";
      const month = getPeriodName(period, every, true);
      if (left_minutes === null)
        return t("retainers.list.used", { hours: formatDuration(used_minutes), period: month });
      return t(left_minutes < 0 ? "retainers.list.over" : "retainers.list.left", {
        hours: formatDuration(Math.abs(left_minutes)),
        period: month,
      });
    },
    [t, formatDay, formatDuration, getHoursLabel, getPeriodName]
  );
};
