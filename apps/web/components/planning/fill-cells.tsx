/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { memo } from "react";
import { times } from "lodash-es";
// plane imports
import type { TPlanLength } from "@plane/types";
import type { TDayLoad, TFill } from "@plane/utils";
import { cn, getFill, sumLoads } from "@plane/utils";
// local imports
import type { TPlanText } from "./helper";
import {
  ACTIVE,
  DAYS_IN_WEEK,
  HATCHED,
  MINUTES_IN_HOUR,
  SIX_MONTHS,
  SIX_WEEKS,
  STRIP_HEIGHTS,
  STRIPED,
  TWO_WEEKS,
} from "./helper";
import { sumWeeks } from "./use-plan-rows";

const FILLS: Readonly<Record<TFill, string>> = {
  off: cn(HATCHED, "text-tertiary"),
  free: "text-tertiary",
  part: "bg-accent-subtle text-primary",
  full: "bg-success-subtle text-primary",
  over: "bg-danger-subtle font-semibold text-danger-primary",
};

/** Without hours per week there is nothing to be over. */
const getCellFill = (load: TDayLoad, hasRoom: boolean): TFill => {
  if (hasRoom) return getFill(load);
  return load.booked ? "part" : "free";
};

/** "6/8", or only the hours when there's nothing to compare with. */
export const writeLoad = ({ booked, room }: TDayLoad, hasRoom: boolean, text: TPlanText): string => {
  if (hasRoom && room) return `${text.formatHours(booked)}/${text.formatHours(room)}`;
  return booked ? text.formatHours(booked) : "";
};

/** From this many hours in one week on it's a team, and its cells only have room for a percentage. */
const TEAM_ROOM = 100 * MINUTES_IN_HOUR;

/** Whole hours, away from the room: 40.2 of 40 is "41/40", and 39.8 is "39/40". */
const writeWeek = (load: TDayLoad, hasRoom: boolean, text: TPlanText): string => {
  const { booked, room } = load;
  if (hasRoom && room >= TEAM_ROOM) return text.formatPercent(booked / room);
  const round = booked > room ? Math.ceil : Math.floor;
  return writeLoad({ ...load, booked: round(booked / MINUTES_IN_HOUR) * MINUTES_IN_HOUR }, hasRoom, text);
};

const WRITERS: Readonly<Record<TPlanLength, (load: TDayLoad, hasRoom: boolean, text: TPlanText) => string>> = {
  [TWO_WEEKS]: (load, hasRoom, text) => writeLoad(load, hasRoom, text),
  [SIX_WEEKS]: ({ booked }, _hasRoom, text) => (booked ? text.formatHours(booked) : ""),
  [SIX_MONTHS]: writeWeek,
};

export const getCellId = (rowKey: string, at: number): string => `plan-${rowKey}-${at}`;

type Props = {
  rowKey: string;
  loads: readonly TDayLoad[];
  hasRoom: boolean;
  span: TPlanLength;
  text: TPlanText;
  /** Where the keyboard is, and the days picked with it. */
  active?: number;
  picked?: { first: number; last: number };
  /** What a screen reader says about the cell the keyboard is on. */
  activeLabel?: string;
};

/** How full each day is. In six weeks every week starts with its sum, and in six months a cell is a week. */
export const FillCells = memo(function FillCells(props: Props) {
  const { rowKey, loads, hasRoom, span, text, active, picked, activeLabel } = props;
  // derived values
  const isByWeek = span === SIX_MONTHS;
  const cells = isByWeek ? sumWeeks(loads, DAYS_IN_WEEK) : loads;
  const write = WRITERS[span];

  return (
    <div role="presentation" className="relative flex flex-col" style={{ height: STRIP_HEIGHTS[span] }}>
      {span === SIX_WEEKS && (
        <div aria-hidden="true" className="flex h-4 shrink-0">
          {times(loads.length / DAYS_IN_WEEK, (week) => (
            <span
              key={week}
              className="truncate border-r border-subtle px-1 text-caption-sm-medium text-tertiary tabular-nums"
              style={{ width: `calc(var(--col) * ${DAYS_IN_WEEK})` }}
            >
              {writeLoad(sumLoads(loads.slice(week * DAYS_IN_WEEK, (week + 1) * DAYS_IN_WEEK)), hasRoom, text)}
            </span>
          ))}
        </div>
      )}
      <div role="presentation" className="flex min-h-0 grow">
        {cells.map((load, at) => {
          const fill = getCellFill(load, hasRoom);
          // A week can add up and still have a day that's too much
          const hasDayOver =
            isByWeek &&
            hasRoom &&
            fill !== "over" &&
            loads.slice(at * DAYS_IN_WEEK, (at + 1) * DAYS_IN_WEEK).some((day) => getFill(day) === "over");
          return (
            <div
              // The days never change places
              // oxlint-disable-next-line react/no-array-index-key
              key={at}
              id={getCellId(rowKey, at)}
              role="gridcell"
              aria-colindex={at + 2}
              aria-label={active === at ? activeLabel : undefined}
              aria-selected={picked ? at >= picked.first && at <= picked.last : undefined}
              className={cn(
                "relative flex shrink-0 items-center justify-center overflow-hidden border-r border-subtle text-caption-sm-regular tabular-nums",
                FILLS[fill],
                hasDayOver && "shadow-[inset_0_-2px_0_var(--border-danger-strong)]",
                picked && at >= picked.first && at <= picked.last && "bg-accent-subtle-active",
                active === at && cn("z-[1]", ACTIVE)
              )}
              style={{ width: "var(--col)" }}
            >
              {write(load, hasRoom, text)}
              {load.maybe > 0 && (
                <span aria-hidden="true" className={cn("absolute inset-x-0 bottom-0 h-1 text-secondary", STRIPED)} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});
