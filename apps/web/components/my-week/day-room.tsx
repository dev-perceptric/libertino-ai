/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TWeekDay } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";

/** The hours of a day, next to how many it has. A holiday and time off say why there are fewer. */
export function DayRoom(props: { day: TWeekDay; minutes: number }) {
  const { day, minutes } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const why = day.holiday ?? (day.away_minutes > 0 ? t("time_weeks.week.time_off") : undefined);

  return (
    <>
      <span className="block text-body-xs-medium whitespace-nowrap text-primary tabular-nums">
        {formatDuration(minutes)}
      </span>
      {day.room_minutes !== null && day.room_minutes > 0 && (
        <span className="block text-caption-md-regular whitespace-nowrap text-tertiary tabular-nums">
          {t("time_weeks.week.of", { hours: formatDuration(day.room_minutes) })}
        </span>
      )}
      {why && <span className="block text-caption-md-regular break-words text-tertiary">{why}</span>}
    </>
  );
}
