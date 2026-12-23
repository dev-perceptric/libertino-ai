/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { memo } from "react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TPlanLength, TPlanProject } from "@plane/types";
import type { TDayLoad } from "@plane/utils";
import { cn, getFileURL } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { BookingBar } from "./booking-bar";
import { FillCells, getCellId } from "./fill-cells";
import type { TPlanText } from "./helper";
import { ACTIVE, HATCHED, LANE_HEIGHT, SIX_MONTHS, STRIP_HEIGHTS, TWO_WEEKS } from "./helper";
import type { TPlanRow } from "./use-plan-rows";
import { isSameRow } from "./use-plan-rows";

/** What the keyboard, the pointer and the selection do to one row. All of it is empty for most rows. */
export type TRowMarks = {
  active?: number;
  picked?: { first: number; last: number };
  activeLabel?: string;
  /** The ids of picked bookings, with commas in between. */
  chosen: string;
  /** The booking that's being dragged. */
  moving?: string;
  /** The hours as they'd be if it were dropped now. */
  preview?: readonly TDayLoad[];
};

type Props = TRowMarks & {
  row: TPlanRow;
  /** Counted from the top of the board, for screen readers. */
  index: number;
  first: string;
  days: number;
  span: TPlanLength;
  projects: ReadonlyMap<string, TPlanProject>;
  text: TPlanText;
};

/** Free and over in these days. Hours that are over on one day don't take away from what's free on another. */
export const getBalance = (loads: readonly TDayLoad[]) => {
  let free = 0;
  let over = 0;
  for (const { room, booked } of loads) {
    free += Math.max(0, room - booked);
    over += Math.max(0, booked - room);
  }
  return { free, over };
};

export const useBalanceText = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return (loads: readonly TDayLoad[]) => {
    const { free, over } = getBalance(loads);
    if (over) return t("planning.day.over", { hours: formatDuration(over) });
    return free ? t("planning.day.free", { hours: formatDuration(free) }) : t("planning.day.full");
  };
};

/** The least height keeps the name and the hours below it readable. */
const MIN_LANES = 1;

export const getRowHeight = (lanes: number, span: TPlanLength): number =>
  span === SIX_MONTHS ? STRIP_HEIGHTS[span] + 1 : STRIP_HEIGHTS[span] + Math.max(MIN_LANES, lanes) * LANE_HEIGHT + 3;

function PersonRowView(props: Props) {
  const { row, index, first, days, span, projects, text, active, picked, activeLabel, chosen, moving, preview } = props;
  // hooks
  const { t } = useTranslation();
  const getBalanceText = useBalanceText();
  // derived values
  const { person, placeholder, name } = row;
  const loads = preview ?? row.loads;
  const { over } = getBalance(loads);
  const hasBars = span !== SIX_MONTHS;
  const balance = row.hasRoom ? getBalanceText(loads) : t("planning.placeholder_row");
  const picks = chosen ? chosen.split(",") : [];

  return (
    <div
      role="row"
      aria-rowindex={index}
      data-row={row.key}
      className="group/row relative flex border-b border-subtle"
      style={{ height: getRowHeight(row.lanes, span) }}
    >
      <div
        id={getCellId(row.key, -1)}
        role="rowheader"
        aria-colindex={1}
        data-name
        title={person?.has_left ? t("planning.left") : name}
        aria-label={active === -1 ? activeLabel : `${name}, ${balance}`}
        className={cn(
          "sticky left-0 z-[2] flex w-(--name) shrink-0 cursor-pointer items-center gap-2 border-r border-subtle bg-surface-1 px-3 group-hover/row:bg-layer-1",
          row.projectId && "pl-8",
          active === -1 && ACTIVE
        )}
      >
        {placeholder ? (
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-full border border-dashed text-caption-sm-medium text-secondary"
            style={{ borderColor: placeholder.color }}
          >
            {name.charAt(0)}
          </span>
        ) : (
          <span aria-hidden="true" className="shrink-0">
            <Avatar size="md" src={getFileURL(person?.avatar_url ?? "")} alt="" fallback={name.charAt(0)} />
          </span>
        )}
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-body-xs-medium text-primary">{name}</span>
          <span className={cn("truncate text-caption-sm-regular", over ? "text-danger-primary" : "text-tertiary")}>
            {placeholder?.role && !over ? placeholder.role : balance}
          </span>
        </span>
        {person?.has_left && <WarningTriangleOutline className="ml-auto size-4 shrink-0 text-danger-primary" />}
      </div>
      <div role="presentation" data-track className="relative">
        <FillCells
          rowKey={row.key}
          loads={loads}
          hasRoom={row.hasRoom}
          span={span}
          text={text}
          active={active}
          picked={picked}
          activeLabel={activeLabel}
        />
        {hasBars && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 overflow-hidden bg-[linear-gradient(to_right,transparent_calc(100%-1px),var(--border-subtle)_0)] bg-size-[var(--col)_100%]"
            style={{ top: STRIP_HEIGHTS[span] }}
          >
            {row.hasRoom && <DaysOff row={row} days={days} hasNames={span === TWO_WEEKS} />}
            {row.bars.map((bar) => (
              <BookingBar
                key={bar.key}
                bar={bar}
                first={first}
                days={days}
                project={bar.kind === "booking" ? projects.get(bar.booking.project_id) : undefined}
                isNamed={!row.projectId}
                isFaded={Boolean(row.shown && bar.kind === "booking" && !row.shown.has(bar.booking.project_id))}
                isPicked={picks.includes(bar.key)}
                isMoving={moving === bar.key}
                text={text}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Weekends, holidays and other days without work, behind the bars. */
function DaysOff(props: { row: TPlanRow; days: number; hasNames: boolean }) {
  const { row, days, hasNames } = props;
  // The name is at the bottom, where the last line of bars is
  const lastLane = Math.max(0, ...row.bars.map(({ lane }) => lane));
  const isCovered = (at: number) => row.bars.some((bar) => bar.lane === lastLane && bar.first <= at && at <= bar.last);
  const holidays = row.off.filter(({ at, kind, name }) => hasNames && kind === "holiday" && name && !isCovered(at));

  return (
    <>
      {row.loads.slice(0, days).map(
        ({ room }, at) =>
          !room && (
            <span
              // The days never change places
              // oxlint-disable-next-line react/no-array-index-key
              key={at}
              className={cn("absolute inset-y-0", HATCHED)}
              style={{ left: `calc(var(--col) * ${at})`, width: "var(--col)" }}
            />
          )
      )}
      {holidays.map(({ at, name }) => (
        <span
          key={at}
          title={name ?? undefined}
          className="absolute bottom-0.5 line-clamp-2 px-1 text-caption-sm-regular leading-3 text-tertiary"
          style={{ left: `calc(var(--col) * ${at})`, width: "var(--col)" }}
        >
          {name}
        </span>
      ))}
    </>
  );
}

/** One person or placeholder. It's only drawn again when something on it changed. */
export const PersonRow = memo(PersonRowView, (before, after) => {
  const { row, ...others } = before;
  const names = Object.keys({ ...others, ...after }) as (keyof Props)[];
  return isSameRow(row, after.row) && names.every((name) => name === "row" || before[name] === after[name]);
});
