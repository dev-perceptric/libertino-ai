/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TDayLoad } from "@plane/utils";
import { getBalance } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";

/** What's free or over in all, and apart from that how many days have too much by themselves. */
const useBalance = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return (loads: readonly TDayLoad[]) => {
    const { free, daysOver } = getBalance(loads);
    if (free < 0) return { sum: t("planning.day.over", { hours: formatDuration(-free) }), isOver: true, days: null };
    return {
      sum: free ? t("planning.day.free", { hours: formatDuration(free) }) : t("planning.day.full"),
      isOver: false,
      days: daysOver ? t("planning.day.days_over", { count: daysOver }) : null,
    };
  };
};

/** "16h free, 1 day over" for a title or a screen reader. */
export const useBalanceText = () => {
  const balance = useBalance();
  return (loads: readonly TDayLoad[]) => {
    const { sum, days } = balance(loads);
    return [sum, days].filter(Boolean).join(", ");
  };
};

/** The same with what's over in red. */
export function Balance(props: { loads: readonly TDayLoad[] }) {
  const { sum, isOver, days } = useBalance()(props.loads);

  return (
    <>
      {isOver ? <span className="font-medium text-danger-primary">{sum}</span> : sum}
      {days && (
        <>
          {", "}
          <span className="font-medium text-danger-primary">{days}</span>
        </>
      )}
    </>
  );
}
