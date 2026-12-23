/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TPersonPattern } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { toWeeks, useHoursText } from "./helper";

/** A normal week: how much in all, and on which days. */
export function HoursSummary(props: { hours: TPersonPattern; isMuted?: boolean }) {
  const { hours, isMuted } = props;
  const { formatTotal, formatWeek } = useHoursText();

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className={cn("text-body-xs-medium", isMuted ? "text-tertiary" : "text-primary")}>
        {formatTotal(hours)}
      </span>
      {hours.minutes &&
        toWeeks(hours.minutes).map((week, index) => (
          // The two weeks have no other name than their place
          // eslint-disable-next-line react/no-array-index-key
          <span key={index} className="text-caption-md-regular text-tertiary">
            {formatWeek(week)}
          </span>
        ))}
    </div>
  );
}
