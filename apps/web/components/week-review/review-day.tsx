/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TWeekReview } from "@plane/types";
// components
import { useWeekDates } from "@/components/my-week/helper";
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { getDayId } from "./helper";

type Props = { day: TWeekReview["days"][number]; children: ReactNode };

/** A day with its hours, next to how many it has. */
export function ReviewDay(props: Props) {
  const { day, children } = props;
  // hooks
  const { t } = useTranslation();
  const { formatLong } = useWeekDates();
  const formatDuration = useDuration();
  // derived values
  const why = day.holiday ?? (day.away_minutes > 0 ? t("time_weeks.week.time_off") : undefined);
  const hours = formatDuration(day.minutes);

  return (
    <section
      id={getDayId(day.date)}
      tabIndex={-1}
      aria-label={formatLong(day.date)}
      className="scroll-mt-4 overflow-hidden rounded-lg border border-subtle outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-subtle bg-layer-1 px-4 py-2">
        <h2 className="text-body-xs-medium text-primary">
          {formatLong(day.date)}
          {why && <span className="font-regular text-tertiary"> · {why}</span>}
        </h2>
        <span className="text-body-xs-regular text-secondary tabular-nums">
          {day.room_minutes
            ? t("time_weeks.send.total_of", { hours, room: formatDuration(day.room_minutes) })
            : hours}
        </span>
      </div>
      <ul className="divide-y divide-subtle">{children}</ul>
    </section>
  );
}
