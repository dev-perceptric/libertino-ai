/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline, DeleteOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type {
  TActivityValue,
  THoursChange,
  THoursPattern,
  THoursPayload,
  TPersonPattern,
  TWorkingHours,
} from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { useDates } from "@/components/project-overview/helper";
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
// hooks
import { getNearest, useFocusNext } from "@/hooks/use-focus-next";
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { HoursSummary } from "./hours-summary";
import { getComingHours, parseHours, toWeeks, useHoursText, WEEKDAYS } from "./helper";
import { WeekFields } from "./week-fields";

const DEFAULT_CALENDAR = "default";
const DAYS_IN_WEEK = 7;

const getNextMonday = () => {
  const day = new Date();
  day.setDate(day.getDate() + ((8 - day.getDay()) % DAYS_IN_WEEK || DAYS_IN_WEEK));
  return toPayloadDate(day);
};

const getRemoveId = (id: string) => `remove-hours-${id}`;

/** The Monday of the week that a day is in. */
const getMonday = (date: string) => {
  const day = parseDay(date);
  day.setDate(day.getDate() - ((day.getDay() + 6) % DAYS_IN_WEEK));
  return toPayloadDate(day);
};

export type THoursTarget = {
  title: string;
  /** Null is the whole workspace. Left out, it's your own. */
  userId?: string | null;
  /** What the form starts with. */
  hours: TPersonPattern & { starts_on?: string };
  /** The week of everyone, which this person can follow. Left out for the workspace itself. */
  everyone?: THoursPattern;
  /** Earlier and coming hours. */
  changes: THoursChange[];
};

type Props = {
  workspaceSlug: string;
  target: THoursTarget;
  calendars: TWorkingHours["calendars"];
  /** False when an admin still has to say yes. */
  countsAtOnce: boolean;
  onClose: () => void;
  onSave: (data: THoursPayload) => Promise<void>;
  /** Drops hours that haven't started. */
  onRemove: (change: THoursChange) => Promise<void>;
};

const HoursForm = observer(function HoursForm(props: Props) {
  const { workspaceSlug, target, calendars, countsAtOnce, onClose, onSave, onRemove } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const { toField, formatTotal, formatWeek, formatChange } = useHoursText();
  const focusNext = useFocusNext();
  const historyId = useId();
  const { data: userProfile } = useUserProfile();
  // states
  const [startsOn, setStartsOn] = useState(target.hours.starts_on ?? getNextMonday());
  const [isSame, setIsSame] = useState(!target.hours.minutes);
  const [weeks, setWeeks] = useState(() =>
    toWeeks(target.hours.minutes ?? target.everyone?.minutes ?? []).map((week) => week.map(toField))
  );
  const [calendarId, setCalendarId] = useState(target.hours.calendar_id);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  // derived values
  const [first = WEEKDAYS.map(() => ""), second] = weeks;
  const hasTwoWeeks = Boolean(second);
  const canPickCalendar = target.userId !== null && calendars.length > 1;
  const coming = getComingHours(target.changes).map((change) => change.id);

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setError(undefined);
    try {
      await action();
    } catch (actionError) {
      setError(getErrorMessage(actionError, t("client_portal.common.try_again")));
    } finally {
      setBusy(undefined);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const minutes = weeks.flat().map(parseHours);
    const valid = minutes.filter((day) => day !== undefined);
    if (!isSame && valid.length < minutes.length) {
      setError(t("working_hours.form.wrong_hours"));
      return;
    }
    void run("save", async () => {
      await onSave({
        starts_on: startsOn,
        minutes: isSame ? null : valid,
        calendar_id: calendarId,
        ...(target.userId === undefined ? {} : { user_id: target.userId }),
      });
      onClose();
    });
  };

  const remove = async (change: THoursChange) => {
    await run(change.id, () => onRemove(change));
    focusNext([...getNearest(coming, change.id).map(getRemoveId), historyId]);
  };

  const formatValue = (field: string, value: TActivityValue) => {
    // Without a calendar of their own they have the same one as everyone
    if (value === null) return t("working_hours.same");
    if (field !== "minutes" || !Array.isArray(value)) return undefined;
    const minutes = value.map(Number);
    return [formatTotal({ minutes }), ...toWeeks(minutes).map(formatWeek)].join(", ");
  };

  const editWeek = (place: number) => (hours: string[]) => {
    setWeeks(weeks.map((week, index) => (index === place ? hours : week)));
    setError(undefined);
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{target.title}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 pb-1">
            <fieldset className="flex flex-col">
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t("working_hours.form.from")}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={parseDay(startsOn)}
                onChange={(day) => day && setStartsOn(toPayloadDate(day))}
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<CalendarOutline />}
              />
              <p className="mt-1.5 text-caption-md-regular text-tertiary">{t("working_hours.form.from_hint")}</p>
            </fieldset>
            {target.everyone && (
              <div className="flex flex-col gap-1.5">
                <CheckboxField
                  size="lg"
                  label={t("working_hours.same")}
                  checked={isSame}
                  onCheckedChange={(checked) => {
                    setIsSame(checked);
                    setError(undefined);
                  }}
                />
                {isSame && (
                  <div className="ps-6">
                    <HoursSummary hours={target.everyone} isMuted />
                  </div>
                )}
              </div>
            )}
            {!isSame && (
              <>
                <WeekFields
                  legend={
                    hasTwoWeeks
                      ? t("working_hours.form.week_of", { date: formatDate(getMonday(startsOn)) })
                      : t("working_hours.form.hours")
                  }
                  hours={first}
                  showsErrors={Boolean(error)}
                  onChange={editWeek(0)}
                />
                {second && (
                  <WeekFields
                    legend={t("working_hours.form.week_after")}
                    hours={second}
                    showsErrors={Boolean(error)}
                    onChange={editWeek(1)}
                  />
                )}
                <CheckboxField
                  size="lg"
                  label={t("working_hours.form.two_weeks")}
                  checked={hasTwoWeeks}
                  onCheckedChange={(checked) => setWeeks(checked ? [first, first] : [first])}
                />
              </>
            )}
            {canPickCalendar && (
              <SelectField
                size="lg"
                label={t("working_hours.form.calendar")}
                options={[
                  { value: DEFAULT_CALENDAR, label: t("working_hours.same") },
                  ...calendars.map(({ id, name }) => ({ value: id, label: name })),
                ]}
                value={calendarId ?? DEFAULT_CALENDAR}
                onValueChange={(value) => setCalendarId(!value || value === DEFAULT_CALENDAR ? null : value)}
              />
            )}
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
            {target.changes.length > 0 && (
              <section className="flex flex-col gap-1 border-t border-subtle pt-4">
                <h3 id={historyId} tabIndex={-1} className="text-body-xs-medium text-secondary outline-none">
                  {t("working_hours.form.history")}
                </h3>
                <ul className="flex flex-col divide-y divide-subtle">
                  {target.changes.map((change) => (
                    <li key={change.id} className="flex flex-col gap-1 py-2">
                      <div className="flex min-h-6 items-center justify-between gap-3">
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-body-xs-regular break-words text-primary">
                            {formatChange(change, target.changes, calendars)}
                          </span>
                          <span className="text-caption-md-regular text-tertiary">
                            {[
                              coming.includes(change.id) && t("working_hours.form.not_started"),
                              change.by && t("working_hours.form.by", { name: change.by }),
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        </span>
                        {countsAtOnce && coming.includes(change.id) && (
                          <IconButton
                            id={getRemoveId(change.id)}
                            type="button"
                            variant="ghost"
                            size="lg"
                            aria-label={t("working_hours.form.remove_from", { date: formatDate(change.starts_on) })}
                            icon={<Icon icon={DeleteOutline} />}
                            disabled={Boolean(busy)}
                            onClick={() => void remove(change)}
                          />
                        )}
                      </div>
                      {change.is_corrected && (
                        <Collapsible
                          hug
                          trigger={
                            <>
                              {t("working_hours.form.corrections")}
                              <span className="sr-only">{formatDate(change.starts_on)}</span>
                            </>
                          }
                        >
                          <RecordActivityList
                            workspaceSlug={workspaceSlug}
                            recordType="working_hours"
                            recordId={change.id}
                            fieldLabel={(field) =>
                              t(field === "minutes" ? "working_hours.form.hours" : "working_hours.form.calendar")
                            }
                            formatValue={formatValue}
                          />
                        </Collapsible>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={t(countsAtOnce ? "client_portal.common.save" : "working_hours.form.send")}
          loading={busy === "save"}
          disabled={Boolean(busy) && busy !== "save"}
        />
      </DialogActions>
    </form>
  );
});

/** Change someone's normal week from a day on. Earlier weeks stay as they were. */
export function HoursDialog(props: Omit<Props, "target"> & { target: THoursTarget | undefined }) {
  const { target, ...formProps } = props;

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">{target && <HoursForm target={target} {...formProps} />}</DialogContent>
    </Dialog>
  );
}
