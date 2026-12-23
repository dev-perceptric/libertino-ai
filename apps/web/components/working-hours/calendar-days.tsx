/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { AddOutline, DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { THoliday, THolidayCalendar } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { useDates } from "@/components/project-overview/helper";
// services
import { WorkingHoursService } from "@/services/working-hours.service";
// local imports
import { DayDialog } from "./day-dialog";

const workingHoursService = new WorkingHoursService();

type Props = {
  workspaceSlug: string;
  calendar: THolidayCalendar;
  onChanged: () => Promise<unknown>;
};

function DayRow(props: Props & { day: THoliday; onMoved: () => void }) {
  const { workspaceSlug, calendar, day, onChanged, onMoved } = props;
  // states
  const [isSaving, setIsSaving] = useState(false);
  // What was picked, until the list has it
  const [isHalfDay, setIsHalfDay] = useState<boolean | undefined>();
  // hooks
  const { t } = useTranslation();
  const { formatDate, formatWeekday } = useDates();

  const run = async (request: () => Promise<unknown>, moves = false) => {
    setIsSaving(true);
    try {
      await request();
      await onChanged();
      if (moves) onMoved();
    } catch (error) {
      showErrorToast(t("working_hours.form.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
      setIsHalfDay(undefined);
    }
  };

  return (
    <li className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className={cn("flex min-w-0 flex-col gap-0.5", day.is_removed && "line-through")}>
        <span className={cn("text-body-xs-medium break-words", day.is_removed ? "text-tertiary" : "text-primary")}>
          {day.name}
          {day.is_removed && <span className="sr-only"> ({t("working_hours.holidays.removed")})</span>}
        </span>
        <span className="text-caption-md-regular text-tertiary">
          {formatWeekday(day.date)}, {formatDate(day.date)}
        </span>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3">
        {day.is_removed ? (
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("working_hours.holidays.bring_back")}
            aria-label={t("working_hours.holidays.bring_back_day", { name: day.name })}
            loading={isSaving}
            onClick={() =>
              void run(
                () => workingHoursService.updateDay(workspaceSlug, calendar.id, day.id, { is_removed: false }),
                true
              )
            }
          />
        ) : (
          <>
            <SwitchField
              size="md"
              switchSize="sm"
              label={t("working_hours.holidays.half_day")}
              checked={isHalfDay ?? day.is_half_day}
              disabled={isSaving}
              onCheckedChange={(checked) => {
                setIsHalfDay(checked);
                void run(() =>
                  workingHoursService.updateDay(workspaceSlug, calendar.id, day.id, { is_half_day: checked })
                );
              }}
            />
            <IconButton
              variant="ghost"
              size="lg"
              aria-label={t("working_hours.holidays.remove_day", { name: day.name })}
              icon={<Icon icon={DeleteOutline} />}
              disabled={isSaving}
              onClick={() => void run(() => workingHoursService.removeDay(workspaceSlug, calendar.id, day.id), true)}
            />
          </>
        )}
      </div>
    </li>
  );
}

/** The days of this year and the next. Removed ones stay at the end, so they can be brought back. */
export function CalendarDays(props: Props) {
  const { workspaceSlug, calendar, onChanged } = props;
  // states
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [isAdding, setIsAdding] = useState(false);
  // refs
  const listRef = useRef<HTMLUListElement>(null);
  // hooks
  const { t } = useTranslation();
  // derived values
  const days = calendar.days.filter((day) => day.date.startsWith(year));
  const sorted = [...days.filter((day) => !day.is_removed), ...days.filter((day) => day.is_removed)];

  return (
    <div className="flex flex-col gap-2 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Tabs variant="contained" stretch="auto" value={year} onValueChange={(value) => setYear(String(value))}>
            <TabsList aria-label={t("working_hours.holidays.year")}>
              {[thisYear, thisYear + 1].map((option) => (
                <Tab key={option} value={String(option)} label={String(option)} />
              ))}
            </TabsList>
          </Tabs>
        </div>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          icon={<Icon icon={AddOutline} />}
          label={t("working_hours.holidays.add_day")}
          onClick={() => setIsAdding(true)}
        />
      </div>
      {sorted.length > 0 ? (
        <ul ref={listRef} tabIndex={-1} className="flex flex-col divide-y divide-subtle outline-none">
          {sorted.map((day) => (
            <DayRow
              key={day.id}
              workspaceSlug={workspaceSlug}
              calendar={calendar}
              day={day}
              onChanged={onChanged}
              // The button that was used is gone, so the keyboard goes on from the list
              onMoved={() => listRef.current?.focus({ preventScroll: true })}
            />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-body-xs-regular text-tertiary">{t("working_hours.holidays.no_days", { year })}</p>
      )}
      <DayDialog
        workspaceSlug={workspaceSlug}
        calendar={calendar}
        year={Number(year)}
        isOpen={isAdding}
        onClose={() => setIsAdding(false)}
        onSaved={async (day) => {
          setYear(day.date.slice(0, 4));
          await onChanged();
        }}
      />
    </div>
  );
}
