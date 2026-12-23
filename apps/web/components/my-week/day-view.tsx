/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import { flushSync } from "react-dom";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { TextButton } from "@makeplane/propel/components/text-button";
import { ChevronLeftOutline, ChevronRightOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { toHoursText, useDuration } from "@/components/time-tracking/helper";
// local imports
import { CellMessages } from "./cell-messages";
import { DayRoom } from "./day-room";
import type { TCellPlace, TShownRow } from "./helper";
import { getCell, getCellKey, useLockText, useRowName, useWeekDates } from "./helper";
import { RowName } from "./row-name";
import type { TCellSaver } from "./use-cell-saver";
import { WeekCell } from "./week-cell";

type Props = {
  week: TTimeWeek;
  rows: readonly TShownRow[];
  saver: TCellSaver;
  day: string;
  onDayChange: (day: string) => void;
  getMinutes: (place: TCellPlace) => number;
  onOpenEntries: (place: TCellPlace, cellId: string) => void;
};

/** A week on a phone: one day at a time, and a card for everything someone worked on. */
export function DayView(props: Props) {
  const { week, rows, saver, day, onDayChange, getMinutes, onOpenEntries } = props;
  // states
  const [focused, setFocused] = useState<string | undefined>();
  // hooks
  const viewId = useId();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const { formatShort, formatNumber, formatLong } = useWeekDates();
  const getName = useRowName();
  const getLockText = useLockText(week);
  // derived values
  const days = week.days.map(({ date }) => date);
  const index = Math.max(days.indexOf(day), 0);
  const shown = week.days[index];
  const getId = (rowIndex: number, date: string) => `${viewId}-${date}-${rowIndex}`;
  const sumDay = (date: string) => rows.reduce((sum, row) => sum + getMinutes({ row, date }), 0);
  const getMessageId = (place: TCellPlace) => `${viewId}-message-${getCellKey(place)}`;
  const getLabel = ({ row, date }: TCellPlace) =>
    `${row.work_item ? "" : `${row.project_name}, `}${getName(row)}, ${formatLong(date)}`;

  if (!shown) return null;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-7 gap-1" role="group" aria-label={t("time_weeks.week.days")}>
        {days.map((date) => {
          const minutes = sumDay(date);
          return (
            <button
              key={date}
              type="button"
              aria-pressed={date === shown.date}
              aria-label={`${formatLong(date)}, ${formatDuration(minutes)}`}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-0.5 rounded-lg border border-transparent py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-accent-strong",
                date === shown.date ? "border-accent-strong bg-accent-subtle text-accent-primary" : "text-secondary",
                date === week.today && date !== shown.date && "border-subtle"
              )}
              onClick={() => onDayChange(date)}
            >
              <span className="text-caption-md-regular">{formatShort(date)}</span>
              <span className="text-body-xs-medium">{formatNumber(date)}</span>
              <span className="text-caption-sm-regular tabular-nums">{toHoursText(minutes) || "–"}</span>
            </button>
          );
        })}
      </div>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1">
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("time_weeks.week.day_before")}
            icon={<Icon icon={ChevronLeftOutline} />}
            disabled={index === 0}
            onClick={() => onDayChange(days[index - 1] ?? shown.date)}
          />
          <h3 aria-live="polite" className="text-body-sm-medium text-primary">
            {formatLong(shown.date)}
          </h3>
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("time_weeks.week.day_after")}
            icon={<Icon icon={ChevronRightOutline} />}
            disabled={index === days.length - 1}
            onClick={() => onDayChange(days[index + 1] ?? shown.date)}
          />
        </div>
        <div className="py-1 text-right">
          <DayRoom day={shown} minutes={sumDay(shown.date)} />
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {rows.map((row, rowIndex) => {
          const place = { row, date: shown.date };
          const id = getId(rowIndex, shown.date);
          const entries = getCell(place)?.entries ?? [];
          const notes = entries.map(({ note }) => note).filter(Boolean);
          const lockText = getLockText(place);
          return (
            <li
              key={row.key}
              // The question before sending goes back to a day
              data-week-day={rowIndex === 0 ? shown.date : undefined}
              className="flex flex-col gap-2 rounded-lg border border-subtle p-3"
            >
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <RowName row={row} name={getName(row)} />
                </div>
                <div className="w-26 shrink-0">
                  <WeekCell
                    // Another day starts with what's saved there
                    key={shown.date}
                    id={id}
                    place={place}
                    label={getLabel(place)}
                    draft={saver.drafts[getCellKey(place)]}
                    lockText={lockText}
                    asksApproval={week.asks_approval}
                    isWide
                    messageId={getMessageId(place)}
                    onCommit={(text) => saver.commit(place, text)}
                    onReset={() => saver.dropDraft(place)}
                    onTyping={() => saver.setIsTyping(true)}
                    onOpenEntries={() => onOpenEntries(place, id)}
                    onFocusChange={(isFocused) => setFocused(isFocused && lockText ? row.key : undefined)}
                  />
                </div>
              </div>
              {focused === row.key && lockText && <p className="text-caption-md-regular text-secondary">{lockText}</p>}
              {entries.length > 0 && (
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-body-xs-regular break-words text-secondary">
                    {notes.length ? notes.join(" · ") : t("time_weeks.entry.no_note")}
                  </p>
                  <span className="shrink-0">
                    <TextButton
                      size="md"
                      variant="primary"
                      label={t(notes.length ? "time_weeks.week.open" : "time_weeks.week.add_note")}
                      aria-label={`${t(notes.length ? "time_weeks.week.open" : "time_weeks.week.add_note")}: ${getLabel(place)}`}
                      onClick={() => onOpenEntries(place, id)}
                    />
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <CellMessages
        drafts={Object.values(saver.drafts)}
        getId={({ place }) => getMessageId(place)}
        getLabel={({ place }) => getLabel(place)}
        onGoOn={(draft) => {
          const { row, date } = draft.place;
          saver.goOn(draft);
          // The button that was pressed goes away, and the cell can be on another day
          flushSync(() => onDayChange(date));
          document
            .getElementById(
              getId(
                rows.findIndex(({ key }) => key === row.key),
                date
              )
            )
            ?.focus();
        }}
      />
    </div>
  );
}
