/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { memo } from "react";
import { chunk } from "lodash-es";
// plane imports
import type { TPlanLength } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import type { TPlanText } from "./helper";
import { DAYS_IN_WEEK, HEADER_HEIGHT, SIX_MONTHS, TWO_WEEKS } from "./helper";

type Props = {
  days: readonly string[];
  span: TPlanLength;
  today: string;
  /** What the rows are. */
  label: string;
  text: TPlanText;
};

/** Neighbouring weeks that start in the same month. */
const getMonths = (weeks: readonly string[]) => {
  const months: { first: string; weeks: number }[] = [];
  for (const week of weeks) {
    const month = months.at(-1);
    if (month?.first.slice(0, "YYYY-MM".length) === week.slice(0, "YYYY-MM".length)) month.weeks += 1;
    else months.push({ first: week, weeks: 1 });
  }
  return months;
};

/** The weeks with their days below, or in six months the months with their weeks. */
export const BoardHeader = memo(function BoardHeader(props: Props) {
  const { days, span, today, label, text } = props;
  // derived values
  const isByWeek = span === SIX_MONTHS;
  const weeks = chunk(days, DAYS_IN_WEEK).map((week) => ({ first: week[0] ?? "", last: week.at(-1) ?? "" }));
  const above = isByWeek
    ? getMonths(weeks.map(({ first }) => first)).map((month) => ({
        key: month.first,
        name: text.formatMonth(month.first),
        columns: month.weeks,
      }))
    : weeks.map(({ first, last }) => ({ key: first, name: text.formatRange(first, last), columns: DAYS_IN_WEEK }));
  const below = isByWeek
    ? weeks.map(({ first, last }) => ({ key: first, isNow: first <= today && today <= last }))
    : days.map((day) => ({ key: day, isNow: day === today }));

  return (
    <div
      role="row"
      aria-rowindex={1}
      className="sticky top-0 z-20 flex border-b border-subtle bg-surface-1"
      style={{ height: HEADER_HEIGHT }}
    >
      <div
        role="columnheader"
        aria-colindex={1}
        className="sticky left-0 z-10 flex w-(--name) shrink-0 items-end border-r border-subtle bg-surface-1 px-3 pb-1.5 text-caption-md-medium text-tertiary"
      >
        {label}
      </div>
      <div role="presentation" className="flex flex-col">
        <div aria-hidden="true" className="flex h-6 shrink-0">
          {above.map(({ key, name, columns }) => (
            <div key={key} className="border-r border-subtle" style={{ width: `calc(var(--col) * ${columns})` }}>
              <span className="sticky left-(--name) inline-block max-w-full truncate px-2 pt-1.5 text-caption-md-medium text-secondary">
                {name}
              </span>
            </div>
          ))}
        </div>
        <div role="presentation" className="flex grow">
          {below.map(({ key, isNow }, at) => (
            <div
              key={key}
              role="columnheader"
              aria-colindex={at + 2}
              aria-current={isNow ? "date" : undefined}
              aria-label={isByWeek ? text.formatDay(key) : text.formatLongDay(key)}
              className="flex shrink-0 items-center justify-center text-caption-md-regular text-tertiary"
              style={{ width: "var(--col)" }}
            >
              <span
                className={cn(
                  "flex items-center justify-center gap-1 rounded-sm tabular-nums",
                  span === TWO_WEEKS ? "px-1.5 py-0.5" : "min-w-5 flex-col px-0.5 leading-none",
                  isNow && "bg-accent-primary font-medium text-inverse"
                )}
              >
                {!isByWeek && <span>{span === TWO_WEEKS ? text.formatWeekday(key) : text.formatLetter(key)}</span>}
                <span>{Number(key.slice("YYYY-MM-".length))}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});
