/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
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
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntryPayload } from "@plane/types";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { MAX_MINUTES, parseDay, showTimeError, toPayloadDate, useDuration } from "./helper";

type Props = {
  title: string;
  /** The work item's key and name */
  workItem?: string;
  /** Without a client there is nobody to bill. */
  clientName: string | null;
  initial: TTimeEntryPayload;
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
const toNumber = (value: string) => (value.trim() ? Number(value.trim().replace(",", ".")) : 0);

const TimeForm = observer(function TimeForm(props: Props) {
  const { title, workItem, clientName, initial, hideDay, cancelLabel, onClose, onThrowAway, onSave, children } = props;
  // states
  const [hours, setHours] = useState(String(Math.floor(initial.minutes / 60) || ""));
  const [minutes, setMinutes] = useState(String(initial.minutes % 60 || ""));
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [isBillable, setIsBillable] = useState(initial.is_billable);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<"save" | "throw_away" | undefined>();
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // The form can sit inside another form, such as a work item's
    e.stopPropagation();
    const total = Math.round(toNumber(hours) * 60 + toNumber(minutes));
    if (!(total >= 1 && total <= MAX_MINUTES) || toNumber(hours) < 0 || toNumber(minutes) < 0) {
      setError(t("time.form.between"));
      return;
    }
    setBusy("save");
    try {
      if ((await onSave({ minutes: total, date, note: note.trim(), is_billable: isBillable })) === false) {
        setBusy(undefined);
        return;
      }
      setToast({
        type: "success",
        title: t("time.form.saved"),
        message: workItem
          ? t("time.form.saved_message", { duration: formatDuration(total), name: workItem })
          : formatDuration(total),
      });
      onClose();
    } catch (saveError) {
      showTimeError(t("time.form.not_saved"), saveError, t("client_portal.common.try_again"));
      setBusy(undefined);
    }
  };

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
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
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
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {clientName && (
              <CheckboxField
                size="lg"
                name="is_billable"
                label={t("time.billable")}
                description={t("time.form.billable_description", { client: clientName })}
                checked={isBillable}
                onCheckedChange={setIsBillable}
              />
            )}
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
              disabled={busy === "save"}
              onClick={() => void handleThrowAway()}
            />
          </span>
        )}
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
