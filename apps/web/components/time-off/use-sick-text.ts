/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequest } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { today } from "@/components/time-tracking/helper";
// local imports
import { addDays, useDays } from "./helper";

/** "You're off sick since Monday", or until when. */
export const useSickText = () => {
  const { t } = useTranslation();
  const { formatWeekday } = useDates();
  const { formatDay } = useDays();

  return useCallback(
    ({ first_day, last_day }: TTimeOffRequest) => {
      const now = today();
      if (last_day) return t("time_off.sick.until", { day: formatDay(last_day) });
      if (first_day >= now) return t("time_off.sick.today");
      // A week ago the name of the day could be either
      return t("time_off.sick.since", {
        day: first_day > addDays(now, -7) ? formatWeekday(first_day) : formatDay(first_day),
      });
    },
    [formatDay, formatWeekday, t]
  );
};
