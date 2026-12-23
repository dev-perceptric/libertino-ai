/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry, TTimeEntryPayload, TTimeLock } from "@plane/types";
import type { TForgottenTimer } from "@plane/utils";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { parseDay, showTimeError, toHoursText, toPayloadDate, useDuration, useLockWords } from "./helper";
import { HoursField } from "./hours-field";
import { StoppedAtField } from "./stopped-at-field";
import type { TEntryPlace } from "./use-entry-place";
import { useEntryPlace } from "./use-entry-place";

type Props = {
  title: string;
  /** The work item's key and name */
  workItem?: string;
  /** Who pays for it, when the page knows. Without a client there is nobody to bill. */
  clientName?: string | null;
  initial: { minutes: number | null } & Omit<TTimeEntryPayload, "minutes"> &
    Partial<Pick<TTimeEntry, "line_name" | "budget_name">>;
  /** Where the time goes, for the budget lines it can go on */
  place?: TEntryPlace;
  /** Why the hours stay as they are. What it's for can still change. */
  locked?: TTimeLock | null;
  /** Something to know before saving, such as who sees the change. */
  info?: string;
  hideDay?: boolean;
  /** Asks when a timer that ran for long really stopped. */
  forgotten?: TForgottenTimer;
  cancelLabel?: string;
  /** The title when saving fails */
  failedTitle?: string;
  onClose: () => void;
  onThrowAway?: () => Promise<void>;
  /** Stops the timer now, and asks what it was for another time. */
  onFinishLater?: (data: Pick<TTimeEntryPayload, "minutes" | "date" | "note">) => Promise<void>;
  /** Resolves once the time is saved. `false` when something is still missing. */
  onSave: (data: TTimeEntryPayload) => Promise<boolean | void>;
  /** Shown above the form */
  children?: ReactNode;
};

const NO_LINE = "none";

const TimeForm = observer(function TimeForm(props: Props) {
  const {
    title,
    workItem,
    clientName: givenClient,
    initial,
    place,
    locked,
    info,
    hideDay,
    forgotten,
    cancelLabel,
    failedTitle,
    onClose,
    onThrowAway,
    onFinishLater,
    onSave,
    children,
  } = props;
  // states
  const [minutes, setMinutes] = useState(forgotten ? null : initial.minutes);
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [isBillable, setIsBillable] = useState(initial.is_billable);
  // Only what someone picks here is sent. Otherwise Libertino finds the line
  const [picked, setPicked] = useState<{ place: string; lineId: string | null } | undefined>();
  const [initialBilled] = useState(() =>
    initial.is_billable && initial.billable_minutes !== undefined && initial.billable_minutes !== initial.minutes
      ? initial.billable_minutes
      : null
  );
  const [billed, setBilled] = useState(initialBilled);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<"save" | "throw_away" | "later" | undefined>();
  // refs
  const formRef = useRef<HTMLFormElement>(null);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getLockWords = useLockWords();
  const { choices, client, hasTwoClients } = useEntryPlace(place, date);
  // derived values
  const lines = choices?.lines ?? [];
  const placeKey = place ? `${place.projectId}:${place.issueId ?? ""}` : "";
  // A choice for one work item says nothing about the next one
  const lineId = picked && picked.place === placeKey ? picked.lineId : undefined;
  const currentLineId = initial.service_id === undefined ? choices?.picked_id : initial.service_id;
  const lineOptions = [
    { value: NO_LINE, label: t("budgets.entry.none") },
    ...lines.map((line) => {
      const { id, name, left_minutes } = line;
      const budget = hasTwoClients && line.client_name ? line.client_name : getBudgetLabel(line, lines);
      return {
        value: id,
        label: name,
        description:
          left_minutes === null
            ? budget
            : t(left_minutes < 0 ? "budgets.entry.option_over" : "budgets.entry.option", {
                budget,
                hours: formatDuration(Math.abs(left_minutes)),
              }),
      };
    }),
    // It's on a line that takes no new time, such as one of a finished budget
    ...(initial.service_id && initial.line_name && !lines.some(({ id }) => id === initial.service_id)
      ? [{ value: initial.service_id, label: initial.line_name, description: initial.budget_name ?? "" }]
      : []),
  ];
  const shownLineId = (lineId === undefined ? currentLineId : lineId) ?? NO_LINE;
  const clientName = givenClient ?? client ?? lines.find(({ id }) => id === shownLineId)?.client_name ?? null;
  const showsBilled = Boolean(clientName && isBillable && choices?.can_bill);
  const isApproved = locked?.reason === "approved";
  const lock = locked && getLockWords(locked);
  const areHoursLocked = Boolean(locked);
  const lineHint = t(hasTwoClients ? "time_weeks.work.two_clients" : "budgets.entry.pick_hint");

  /** Somebody has to fill in the hours first. A number it can't read already says so. */
  const askForHours = () => {
    setError(t("time_weeks.hours.needed"));
    const field = formRef.current?.elements.namedItem("hours");
    if (field instanceof HTMLElement) field.focus();
  };

  const run = async (name: NonNullable<typeof busy>, request: () => Promise<boolean | void>, errorTitle: string) => {
    setBusy(name);
    try {
      if ((await request()) !== false) {
        onClose();
        return;
      }
    } catch (requestError) {
      showTimeError(errorTitle, requestError, t("client_portal.common.try_again"));
    }
    setBusy(undefined);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // The form can sit inside another form, such as a work item's
    e.stopPropagation();
    if (minutes === null) {
      askForHours();
      return;
    }
    const data: TTimeEntryPayload = {
      minutes,
      date,
      note: note.trim(),
      is_billable: isBillable && !(showsBilled && billed === 0),
      // Left alone, it follows the hours worked
      ...(showsBilled && billed !== initialBilled && { billable_minutes: billed ?? minutes }),
      ...(lineId !== undefined && { service_id: lineId }),
    };
    void run(
      "save",
      async () => {
        if ((await onSave(data)) === false) return false;
        const duration = formatDuration(minutes);
        setToast({
          type: "success",
          title: t("time.form.saved"),
          message: workItem ? t("time.form.saved_message", { duration, name: workItem }) : duration,
        });
        return true;
      },
      failedTitle ?? t("time.form.not_saved")
    );
  };

  const handleThrowAway = () =>
    run(
      "throw_away",
      async () => {
        await onThrowAway?.();
        setToast({ type: "info", title: t("time.timer.thrown_away"), message: t("time.timer.thrown_away_message") });
      },
      t("time.timer.failed")
    );

  const handleFinishLater = () => {
    if (minutes === null) {
      askForHours();
      return;
    }
    void run(
      "later",
      async () => {
        await onFinishLater?.({ minutes, date, note: note.trim() });
        setToast({
          type: "success",
          title: t("time_weeks.to_finish.kept"),
          message: t("time_weeks.to_finish.kept_message"),
        });
      },
      failedTitle ?? t("time.form.not_saved")
    );
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            {workItem && <DialogDescription>{workItem}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {children}
            {lock && (
              <p className="rounded-lg border border-subtle bg-layer-1 px-3 py-2.5 text-body-xs-regular text-secondary">
                {lock.text} {isApproved ? t("time_weeks.lock.line_can_change") : lock.opens}
              </p>
            )}
            {forgotten && (
              <StoppedAtField
                timer={forgotten}
                onChange={(stopped) => {
                  setMinutes(stopped);
                  setError(undefined);
                }}
              />
            )}
            <HoursField
              name="hours"
              label={t("time.form.hours")}
              value={minutes}
              isRequired
              disabled={areHoursLocked}
              error={error}
              onChange={(value) => {
                setMinutes(value);
                setError(undefined);
              }}
            />
            {!hideDay && !areHoursLocked && (
              <fieldset className="flex flex-col">
                <legend className="mb-1.5 text-body-sm-medium text-primary">{t("time.form.day")}</legend>
                <DateSelect
                  variant="select-md"
                  className="w-full max-w-none"
                  value={parseDay(date)}
                  onChange={(day) => day && setDate(toPayloadDate(day))}
                  maxDate={new Date()}
                  weekStartsOn={userProfile?.start_of_the_week}
                  icon={<CalendarOutline />}
                />
              </fieldset>
            )}
            <InputField
              size="lg"
              orientation="vertical"
              name="note"
              autoComplete="off"
              label={t("time.form.note")}
              placeholder={t("time.form.note_placeholder")}
              maxLength={500}
              disabled={isApproved}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {place && lineOptions.length > 1 && (isApproved || !locked) && (
              <SelectField
                size="lg"
                label={t("budgets.entry.line")}
                options={lineOptions}
                value={shownLineId}
                hint={lines.length > 0 && shownLineId === NO_LINE ? lineHint : undefined}
                onValueChange={(value) =>
                  setPicked({ place: placeKey, lineId: !value || value === NO_LINE ? null : value })
                }
              />
            )}
            {clientName && !locked && (
              <CheckboxField
                size="lg"
                name="is_billable"
                label={t("time.billable")}
                description={t("time.form.billable_description", { client: clientName })}
                checked={isBillable}
                onCheckedChange={setIsBillable}
              />
            )}
            {showsBilled && !locked && (
              <HoursField
                name="billed"
                label={t("budgets.entry.billed_hours")}
                hint={t("budgets.entry.billed_hours_description")}
                placeholder={toHoursText(minutes)}
                allowsNothing
                value={billed}
                onChange={setBilled}
              />
            )}
            {info && <p className="text-caption-md-regular text-tertiary">{info}</p>}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {onThrowAway && (
          <span className="mr-auto">
            <Button
              variant="danger-outline"
              size="md"
              stretch="auto"
              label={t("time.timer.throw_away")}
              loading={busy === "throw_away"}
              disabled={busy !== undefined && busy !== "throw_away"}
              onClick={() => void handleThrowAway()}
            />
          </span>
        )}
        {onFinishLater ? (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time_weeks.to_finish.later")}
            loading={busy === "later"}
            disabled={busy !== undefined && busy !== "later"}
            onClick={handleFinishLater}
          />
        ) : (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={cancelLabel ?? t("time.form.cancel")}
            onClick={onClose}
          />
        )}
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time.form.save")}
          loading={busy === "save"}
          disabled={busy !== undefined && busy !== "save"}
        />
      </DialogActions>
    </form>
  );
});

/** Hours, a note and whether the client pays. Used to stop a timer, log time and fix an entry. */
export function TimeFormDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <TimeForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
