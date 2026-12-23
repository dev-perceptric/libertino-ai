/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import { sortBy } from "lodash-es";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetPeriod, TEvery, TExtraHours, TLineMonth } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { usePeriodName } from "./helper";
import type { TPeriodDates } from "./period-name";
import { addDays, getPeriodOf } from "./period-name";

type TSource = TLineMonth["sources"][number];

/** The same month can come up on more than one line. */
const addUp = (sources: TSource[]): TSource[] => {
  const minutes = new Map<string | null, number>();
  for (const source of sources) minutes.set(source.starts_on, (minutes.get(source.starts_on) ?? 0) + source.minutes);
  const carried = [...minutes]
    .map(([starts_on, total]) => ({ starts_on, minutes: total }))
    .filter(({ minutes: total }) => total !== 0);
  // The oldest first, and what someone set by hand last
  return sortBy(carried, "starts_on");
};

/** "40h this month + 6h from May". Nothing when all hours are the month's own. */
export const useWhereFrom = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  return useCallback(
    (period: TPeriodDates & Pick<TBudgetPeriod, "is_current">, every: TEvery, own: number, sources: TSource[]) => {
      const carried = addUp(sources);
      if (carried.length === 0) return undefined;
      const hours = formatDuration(own);
      const parts = carried.map(({ starts_on, minutes }) => {
        const values = { hours: formatDuration(Math.abs(minutes)) };
        if (!starts_on) return t(minutes < 0 ? "retainers.answer.by_hand_less" : "retainers.answer.by_hand", values);
        const from = getPeriodName(getPeriodOf(starts_on, every), every, true);
        return t(minutes < 0 ? "retainers.answer.taken" : "retainers.answer.from", { ...values, period: from });
      });
      return [
        period.is_current
          ? t("retainers.answer.own_current", { hours, every })
          : t("retainers.answer.own", { hours, period: getPeriodName(period, every, true) }),
        ...parts,
      ].join(" ");
    },
    [t, formatDuration, getPeriodName]
  );
};

const EXTRA: Record<TExtraHours, "nobody_pays" | "extra_hours" | "from_next"> = {
  given_away: "nobody_pays",
  billed: "extra_hours",
  from_next: "from_next",
};

/** What happens with the hours that were too many: "5h come off August". */
export const useExtraHours = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  return useCallback(
    (period: TPeriodDates, every: TEvery, rule: TExtraHours, minutes: number) =>
      t(`retainers.answer.${EXTRA[rule]}`, {
        hours: formatDuration(minutes),
        period: getPeriodName(getPeriodOf(addDays(period.ends_on, 1), every), every, true),
      }),
    [t, formatDuration, getPeriodName]
  );
};
