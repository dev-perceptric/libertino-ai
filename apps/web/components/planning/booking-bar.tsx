/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { memo } from "react";
// plane imports
import { FileOutline, RepeatOutline, WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlanProject } from "@plane/types";
import { cn, getCutEnds } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import type { TPlanText } from "./helper";
import { FADED, getProjectColor, LANE_HEIGHT, STRIPED } from "./helper";
import type { TBar } from "./use-plan-rows";

/** From this many days on, a bar has room for its hours too. */
const DAYS_FOR_HOURS = 3;

type Props = {
  bar: TBar;
  /** The first day on the board and how many there are, to see which bars go on outside of it. */
  first: string;
  days: number;
  project: TPlanProject | undefined;
  /** By project, everyone's bars have the same name. Their hours say more. */
  isNamed: boolean;
  isFaded: boolean;
  isPicked: boolean;
  isMoving: boolean;
  text: TPlanText;
};

const getPlace = ({ first, last, lane }: TBar) => ({
  left: `calc(var(--col) * ${first} + 2px)`,
  width: `calc(var(--col) * ${last - first + 1} - 5px)`,
  top: lane * LANE_HEIGHT + 1,
  height: LANE_HEIGHT - 3,
});

/** One booking on the board. For a screen reader it's in the details of its days, so here it's only a picture. */
function Booking(props: Omit<Props, "bar"> & { bar: TBar; booking: TBooking }) {
  const { bar, booking, first, days, project, isNamed, isFaded, isPicked, isMoving, text } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const name = project?.name ?? t("planning.private_project");
  const hours = formatDuration(booking.all_minutes);
  const title = [
    name,
    text.formatRange(booking.first_day, booking.last_day),
    hours,
    !booking.is_firm && t("planning.maybe"),
    booking.work_item?.label,
    booking.note,
    booking.away_days > 0 && t("planning.booked_while_away", { count: booking.away_days }),
  ].filter(Boolean);
  const cut = getCutEnds(booking, { first, days });
  const isLong = bar.last - bar.first + 1 >= DAYS_FOR_HOURS;

  return (
    <div
      aria-hidden="true"
      data-bar={booking.id}
      title={title.join("\n")}
      className={cn(
        "group/bar absolute flex cursor-pointer items-center gap-1 overflow-hidden rounded-sm border-l-[3px] px-1.5 text-caption-sm-medium select-none hover:brightness-95 dark:hover:brightness-110",
        isFaded ? FADED : getProjectColor(booking.project_id),
        !booking.is_firm && STRIPED,
        cut.start && "rounded-l-none border-l-0",
        cut.end && "rounded-r-none",
        isMoving && "opacity-40",
        isPicked && "ring-2 ring-accent-strong"
      )}
      style={getPlace(bar)}
    >
      {booking.away_days > 0 && <WarningTriangleOutline className="size-3 shrink-0 text-danger-primary" />}
      <span className={cn("truncate", !booking.is_firm && "text-primary")}>{isNamed ? name : hours}</span>
      {isNamed && isLong && (
        <span className={cn("font-normal shrink-0", !booking.is_firm && "text-primary")}>{hours}</span>
      )}
      {booking.series_id && <RepeatOutline className="size-3 shrink-0" />}
      {booking.note && <FileOutline className="size-3 shrink-0" />}
      {booking.can_change && (
        <>
          {!cut.start && <span data-edge="start" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" />}
          {!cut.end && <span data-edge="end" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" />}
        </>
      )}
    </div>
  );
}

const HIDDEN_WORK = { busy: "planning.busy", busy_maybe: "planning.busy", time_off: "planning.day.time_off" } as const;

export const BookingBar = memo(function BookingBar(props: Props) {
  const { bar } = props;
  // hooks
  const { t } = useTranslation();

  if (bar.kind === "booking") return <Booking {...props} booking={bar.booking} />;
  return (
    <div
      aria-hidden="true"
      className={cn(
        "absolute flex items-center overflow-hidden rounded-sm px-1.5 text-caption-sm-medium text-secondary select-none",
        bar.kind === "time_off" ? "border border-dashed border-strong bg-surface-1" : "bg-layer-3",
        bar.kind === "busy_maybe" && STRIPED
      )}
      style={getPlace(bar)}
    >
      <span className="truncate">{t(HIDDEN_WORK[bar.kind])}</span>
    </div>
  );
});
