/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { CellMessages } from "./cell-messages";
import type { TCellPlace, TShownRow } from "./helper";
import { getCell, getCellKey, useLockText, useRowName, useWeekDates } from "./helper";
import { RowName } from "./row-name";
import type { TCellSaver } from "./use-cell-saver";
import type { TMove } from "./week-cell";
import { WeekCell } from "./week-cell";
import { DayRoom } from "./day-room";

const HEAD = "px-2 py-2 text-caption-md-medium font-medium text-tertiary";

const STEPS: Record<TMove, readonly [row: number, day: number]> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

type Props = {
  week: TTimeWeek;
  rows: readonly TShownRow[];
  saver: TCellSaver;
  getMinutes: (place: TCellPlace) => number;
  onOpenEntries: (place: TCellPlace, cellId: string) => void;
};

/** A week as a table: what someone worked on, by day. All of it works with the keyboard alone. */
export function WeekGrid(props: Props) {
  const { week, rows, saver, getMinutes, onOpenEntries } = props;
  // states
  const [focused, setFocused] = useState<string | undefined>();
  // hooks
  const gridId = useId();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const { formatShort, formatNumber, formatLong } = useWeekDates();
  const getName = useRowName();
  const getLockText = useLockText(week);
  // derived values
  const days = week.days.map(({ date }) => date);
  const day = today();
  const getId = (row: number, column: number) => `${gridId}-${row}-${column}`;
  const getMessageId = (place: TCellPlace) => `${gridId}-message-${getCellKey(place)}`;
  const getLabel = ({ row, date }: TCellPlace) =>
    `${row.work_item ? "" : `${row.project_name}, `}${getName(row)}, ${formatLong(date)}`;
  /** What to know about the cell with the focus. */
  const getHint = (place: TCellPlace) => {
    const count = getCell(place)?.entries.length ?? 0;
    return count > 1 ? t("time_weeks.week.many", { count }) : getLockText(place);
  };
  const sumDay = (date: string) => rows.reduce((sum, row) => sum + getMinutes({ row, date }), 0);
  const sumRow = (row: TShownRow) => days.reduce((sum, date) => sum + getMinutes({ row, date }), 0);
  const total = days.reduce((sum, date) => sum + sumDay(date), 0);

  const move = (row: number, column: number, to: TMove) => {
    const [down, right] = STEPS[to];
    document.getElementById(getId(row + down, column + right))?.focus();
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-lg border border-subtle">
        <table className="w-full min-w-200 border-collapse">
          <caption className="sr-only">{t("time_weeks.week.caption")}</caption>
          <thead className="border-b border-subtle bg-layer-1">
            <tr>
              <th scope="col" className={cn(HEAD, "px-4 text-left")}>
                {t("time.report.entry")}
              </th>
              {days.map((date) => (
                <th
                  key={date}
                  scope="col"
                  aria-current={date === day ? "date" : undefined}
                  className={cn(HEAD, "w-24 text-right", date === day && "text-accent-primary")}
                >
                  {formatShort(date)} {formatNumber(date)}
                </th>
              ))}
              <th scope="col" className={cn(HEAD, "w-30 pr-4 text-right")}>
                {t("time_weeks.week.total")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {rows.map((row, rowIndex) => (
              <tr key={row.key}>
                <th scope="row" className="font-normal max-w-72 min-w-52 px-4 py-2 text-left">
                  <RowName row={row} name={getName(row)} />
                </th>
                {days.map((date, column) => {
                  const place = { row, date };
                  const id = getId(rowIndex, column);
                  return (
                    <td
                      key={date}
                      // The question before sending goes back to a day
                      data-week-day={rowIndex === 0 ? date : undefined}
                      className={cn("p-1.5", date === day && "bg-accent-subtle/40")}
                    >
                      <WeekCell
                        id={id}
                        place={place}
                        label={getLabel(place)}
                        draft={saver.drafts[getCellKey(place)]}
                        lockText={getLockText(place)}
                        asksApproval={week.asks_approval}
                        messageId={getMessageId(place)}
                        onCommit={(text) => saver.commit(place, text)}
                        onReset={() => saver.dropDraft(place)}
                        onTyping={() => saver.setIsTyping(true)}
                        onOpenEntries={() => onOpenEntries(place, id)}
                        onMove={(to) => move(rowIndex, column, to)}
                        onFocusChange={(isFocused) => setFocused(isFocused ? getHint(place) : undefined)}
                      />
                    </td>
                  );
                })}
                <td className="py-2 pr-4 pl-2 text-right text-body-xs-medium whitespace-nowrap text-primary tabular-nums">
                  {formatDuration(sumRow(row))}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-subtle bg-layer-1">
            <tr>
              <th scope="row" className={cn(HEAD, "px-4 text-left align-top leading-6")}>
                {t("time_weeks.week.per_day")}
              </th>
              {week.days.map((shown) => (
                <td key={shown.date} className="px-2 py-2 text-right align-top">
                  <DayRoom day={shown} minutes={sumDay(shown.date)} />
                </td>
              ))}
              <td className="py-2 pr-4 pl-2 text-right align-top whitespace-nowrap">
                <span className="block text-body-xs-semibold text-primary tabular-nums">{formatDuration(total)}</span>
                {week.room_minutes !== null && (
                  <span className="block text-caption-md-regular text-tertiary tabular-nums">
                    {t("time_weeks.week.of", { hours: formatDuration(week.room_minutes) })}
                  </span>
                )}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <CellMessages
        drafts={Object.values(saver.drafts)}
        getId={({ place }) => getMessageId(place)}
        getLabel={({ place }) => getLabel(place)}
        onGoOn={(draft) => {
          saver.goOn(draft);
          // The button that was pressed goes away
          const row = rows.findIndex(({ key }) => key === draft.place.row.key);
          document.getElementById(getId(row, days.indexOf(draft.place.date)))?.focus();
        }}
      />
      <p className="text-caption-md-regular text-tertiary">{focused ?? t("time_weeks.week.keys")}</p>
    </div>
  );
}
