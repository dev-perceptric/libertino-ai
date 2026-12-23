/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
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
import type { TTimeEntry, TTimeEntryPayload } from "@plane/types";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useWorkItemLine } from "@/hooks/use-budgets";
// local imports
import { MAX_MINUTES, parseDay, showTimeError, toPayloadDate, useDuration } from "./helper";
import type { TFullLine } from "./used-up";
import { isUsedUp, UsedUpActions, UsedUpMessage, useLineHint } from "./used-up";

type Props = {
  title: string;
  /** The work item's key and name */
  workItem?: string;
  /** Without a client there is nobody to bill. */
  clientName: string | null;
  initial: TTimeEntryPayload & Partial<Pick<TTimeEntry, "line_name" | "budget_name">>;
  /** Where the work item is, for the budget lines its time can go on */
  place?: { workspaceSlug: string; projectId: string; issueId: string };
  hideDay?: boolean;
  cancelLabel?: string;
  onClose: () => void;
  onThrowAway?: () => Promise<void>;
  /** Resolves once the time is saved. `false` when something is still missing. */
  onSave: (data: TTimeEntryPayload) => Promise<boolean | void>;
  /** Shown above the form */
  children?: ReactNode;
};

/** People type "1.5" and "1,5". Empty counts as nothing. */
const NO_LINE = "none";

const toNumber = (value: string) => (value.trim() ? Number(value.trim().replace(",", ".")) : 0);

const TimeForm = observer(function TimeForm(props: Props) {
  const { title, workItem, clientName, initial, place, hideDay, cancelLabel, onClose, onThrowAway, onSave, children } =
    props;
  // states
  const [hours, setHours] = useState(String(Math.floor(initial.minutes / 60) || ""));
  const [minutes, setMinutes] = useState(String(initial.minutes % 60 || ""));
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [isBillable, setIsBillable] = useState(initial.is_billable);
  // Only what someone picks here is sent. Otherwise Libertino finds the line
  const [picked, setPicked] = useState<{ issueId: string; lineId: string | null } | undefined>();
  const [initialBilled] = useState(() =>
    initial.is_billable && initial.billable_minutes !== undefined && initial.billable_minutes !== initial.minutes
      ? String(Number((initial.billable_minutes / 60).toFixed(2)))
      : ""
  );
  const [billed, setBilled] = useState(initialBilled);
  const [billedError, setBilledError] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<"save" | "throw_away" | undefined>();
  const [full, setFull] = useState<TFullLine | undefined>();
  // refs
  const fullRef = useRef<HTMLParagraphElement>(null);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getLineHint = useLineHint();
  const { data: lineData } = useWorkItemLine(
    place?.workspaceSlug ?? "",
    place?.projectId ?? "",
    place?.issueId ?? "",
    date
  );
  // derived values
  const choices = place && lineData;
  const lines = choices?.lines ?? [];
  // A choice for one work item says nothing about the next one
  const lineId = picked && picked.issueId === place?.issueId ? picked.lineId : undefined;
  const currentLineId = initial.service_id === undefined ? choices?.picked_id : initial.service_id;
  const lineOptions = [
    { value: NO_LINE, label: t("budgets.entry.none") },
    ...lines.map((line) => {
      const { id, name, left_minutes } = line;
      const budget = getBudgetLabel(line, lines);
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
  const shownLine = lines.find(({ id }) => id === shownLineId);
  // Its own time is part of what's used, so it can't be in its own way
  const isOwnLine = shownLine && shownLine.id === initial.service_id;
  const lineHint = shownLine && !(isOwnLine && (shownLine.left_minutes ?? 0) <= 0) && getLineHint(shownLine);
  const showsBilled = Boolean(clientName && isBillable && choices?.can_bill);

  // The message about a full line takes the focus once it's there
  useEffect(() => {
    if (full) fullRef.current?.focus();
  }, [full]);

  const save = async (data: TTimeEntryPayload, isSplit = false) => {
    setBusy("save");
    try {
      if ((await onSave(data)) === false) {
        setBusy(undefined);
        return;
      }
      const left = isSplit && full ? full.conflict.left_minutes : 0;
      if (full && left > 0)
        setToast({
          type: "success",
          title: t("time.form.saved"),
          message: t("budget_limits.split.description", {
            left: formatDuration(left),
            line: full.conflict.line_name,
            rest: formatDuration(full.minutes - left),
          }),
        });
      else
        setToast({
          type: "success",
          title: t("time.form.saved"),
          message: workItem
            ? t("time.form.saved_message", { duration: formatDuration(data.minutes), name: workItem })
            : formatDuration(data.minutes),
        });
      onClose();
    } catch (saveError) {
      if (isUsedUp(saveError))
        setFull({
          conflict: saveError,
          data,
          minutes: data.is_billable ? (data.billable_minutes ?? data.minutes) : data.minutes,
          period: shownLine?.period,
        });
      else showTimeError(t("time.form.not_saved"), saveError, t("client_portal.common.try_again"));
      setBusy(undefined);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // The form can sit inside another form, such as a work item's
    e.stopPropagation();
    const total = Math.round(toNumber(hours) * 60 + toNumber(minutes));
    if (!(total >= 1 && total <= MAX_MINUTES) || toNumber(hours) < 0 || toNumber(minutes) < 0) {
      setError(t("time.form.between"));
      return;
    }
    const billedMinutes = billed.trim() ? Math.round(toNumber(billed) * 60) : total;
    if (showsBilled && !(billedMinutes >= 0 && billedMinutes <= MAX_MINUTES)) {
      setBilledError(t("budgets.line.invalid_number"));
      return;
    }
    const data: TTimeEntryPayload = {
      minutes: total,
      date,
      note: note.trim(),
      is_billable: isBillable && !(showsBilled && billedMinutes === 0),
      // Left alone, it follows the hours worked
      ...(showsBilled && billed.trim() !== initialBilled && { billable_minutes: billedMinutes }),
      ...(lineId !== undefined && { service_id: lineId }),
    };
    await save(data);
  };

  /** Other answers may fit, so the message about the line is over. */
  const forget = () => setFull(undefined);

  const handleThrowAway = async () => {
    if (!onThrowAway) return;
    setBusy("throw_away");
    try {
      await onThrowAway();
      setToast({ type: "info", title: t("time.timer.thrown_away"), message: t("time.timer.thrown_away_message") });
      onClose();
    } catch (throwError) {
      showTimeError(t("time.timer.failed"), throwError, t("client_portal.common.try_again"));
      setBusy(undefined);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} onChange={forget} noValidate className="flex min-h-0 flex-1 flex-col">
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
            <div className="flex flex-col gap-1.5">
              <div className="grid grid-cols-2 gap-3">
                <InputField
                  size="lg"
                  orientation="vertical"
                  name="hours"
                  inputMode="decimal"
                  autoComplete="off"
                  label={t("time.form.hours")}
                  placeholder="0"
                  value={hours}
                  aria-invalid={Boolean(error)}
                  onChange={(e) => {
                    setHours(e.target.value);
                    setError(undefined);
                  }}
                />
                <InputField
                  size="lg"
                  orientation="vertical"
                  name="minutes"
                  inputMode="numeric"
                  autoComplete="off"
                  label={t("time.form.minutes")}
                  placeholder="0"
                  value={minutes}
                  aria-invalid={Boolean(error)}
                  onChange={(e) => {
                    setMinutes(e.target.value);
                    setError(undefined);
                  }}
                />
              </div>
              {error && (
                <p role="alert" className="text-caption-md-regular text-danger-primary">
                  {error}
                </p>
              )}
            </div>
            {!hideDay && (
              <fieldset className="flex flex-col">
                <legend className="mb-1.5 text-body-sm-medium text-primary">{t("time.form.day")}</legend>
                <DateSelect
                  variant="select-md"
                  className="w-full max-w-none"
                  value={parseDay(date)}
                  onChange={(day) => {
                    if (day) setDate(toPayloadDate(day));
                    forget();
                  }}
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
              hint={
                shownLine?.shares_notes
                  ? t(clientName ? "budget_limits.entry.shares_notes" : "budget_limits.entry.shares_notes_plain", {
                      client: clientName ?? "",
                    })
                  : undefined
              }
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {place && lineOptions.length > 1 && (
              <SelectField
                size="lg"
                label={t("budgets.entry.line")}
                options={lineOptions}
                value={shownLineId}
                hint={
                  lines.length > 0 && shownLineId === NO_LINE ? t("budgets.entry.pick_hint") : lineHint || undefined
                }
                onValueChange={(value) => {
                  setPicked({ issueId: place.issueId, lineId: !value || value === NO_LINE ? null : value });
                  forget();
                }}
              />
            )}
            {clientName && (
              <CheckboxField
                size="lg"
                name="is_billable"
                label={t("time.billable")}
                description={t("time.form.billable_description", { client: clientName })}
                checked={isBillable}
                onCheckedChange={(isOn) => {
                  setIsBillable(isOn);
                  forget();
                }}
              />
            )}
            {showsBilled && (
              <InputField
                size="lg"
                orientation="vertical"
                name="billed"
                inputMode="decimal"
                autoComplete="off"
                label={t("budgets.entry.billed_hours")}
                hint={t("budgets.entry.billed_hours_description")}
                error={billedError}
                value={billed}
                onChange={(e) => {
                  setBilled(e.target.value);
                  setBilledError(undefined);
                }}
              />
            )}
            {full && <UsedUpMessage full={full} ref={fullRef} />}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {full && (
          <UsedUpActions
            full={full}
            busy={busy === "save"}
            onSave={(data, isSplit) => void save(data, isSplit)}
            cancelLabel={cancelLabel ?? t("time.form.cancel")}
            onCancel={onClose}
          />
        )}
        {!full && onThrowAway && (
          <span className="mr-auto">
            <Button
              variant="danger-outline"
              size="md"
              stretch="auto"
              label={t("time.timer.throw_away")}
              loading={busy === "throw_away"}
              disabled={busy === "save"}
              onClick={() => void handleThrowAway()}
            />
          </span>
        )}
        {!full && (
          <>
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={cancelLabel ?? t("time.form.cancel")}
              onClick={onClose}
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              stretch="auto"
              label={t("time.form.save")}
              loading={busy === "save"}
              disabled={busy === "throw_away"}
            />
          </>
        )}
      </DialogActions>
    </form>
  );
});

/** Hours, minutes, a note and whether the client pays. Used to stop a timer, log time and fix an entry. */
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
