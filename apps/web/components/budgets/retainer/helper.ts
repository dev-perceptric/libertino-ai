/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TEvery } from "@plane/types";
// components
import { getIntlLocale, parseDay, today } from "@/components/time-tracking/helper";
// local imports
import type { TPeriodDates } from "./period-name";
import { getPeriodName } from "./period-name";

/** What people call a month of a retainer: "June 2026". In a sentence this year is left out: "June". */
export const usePeriodName = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (period: TPeriodDates, every: TEvery | "", isInSentence = false) =>
      getPeriodName(
        period,
        every || "month",
        getIntlLocale(currentLocale),
        isInSentence ? parseDay(today()).getFullYear() : undefined
      ),
    [currentLocale]
  );
};
