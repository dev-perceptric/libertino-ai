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
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry, TTimeEntryPayload, TTimeLock } from "@plane/types";
import type { TForgottenTimer } from "@plane/utils";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { isUsedUp, parseDay, showTimeError, toHoursText, toPayloadDate, useDuration, useLockWords } from "./helper";
import { HoursField } from "./hours-field";
import { getUsualLine, LineField } from "./line-field";
import { StoppedAtField } from "./stopped-at-field";
import type { TEntryPlace } from "./use-entry-place";
import { useEntryPlace } from "./use-entry-place";
import type { TFullLine } from "./used-up";
import { UsedUpActions, UsedUpMessage } from "./used-up";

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
  /** Someone picked other work, so the line it's on may not fit anymore. */
  isMoved?: boolean;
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
  /** Resolves once the time is saved. */
  onSave: (data: TTimeEntryPayload) => Promise<unknown>;
  /** Looks at the fields above the form before it saves. False when something is missing there. */
  onCheck?: () => boolean;
  /** Shown above the form */
  children?: ReactNode;
};

const TimeForm = observer(function TimeForm(props: Props) {
  const {
    title,
    workItem,
    clientName: givenClient,
    initial,
    place,
    isMoved = false,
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
    onCheck,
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
  /** How often something was missing. */
  const [problems, setProblems] = useState(0);
  const [busy, setBusy] = useState<"save" | "throw_away" | "later" | undefined>();
  const [full, setFull] = useState<TFullLine | undefined>();
  // refs
  const fullRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getLockWords = useLockWords();
  const entryPlace = useEntryPlace(place, date);
  const { choices, client } = entryPlace;
  // derived values
  const lines = choices?.lines ?? [];
  const placeKey = place ? `${place.projectId}:${place.issueId ?? ""}` : "";
  // A choice for one work item says nothing about the next one
  const lineId = picked && picked.place === placeKey ? picked.lineId : undefined;
  const shownLineId = lineId === undefined ? getUsualLine(entryPlace, initial.service_id, isMoved) : lineId;
  const shownLine = lines.find(({ id }) => id === shownLineId);
  const clientName = givenClient ?? client ?? shownLine?.client_name ?? null;
  const showsBilled = Boolean(clientName && isBillable && choices?.can_bill);
  const isApproved = locked?.reason === "approved";
  const lock = locked && getLockWords(locked);
  const areHoursLocked = Boolean(locked);

  // To the first field with a problem, once all of them show it
  useEffect(() => {
    if (problems) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);

  // The message about a full line takes the focus once it's there
  useEffect(() => {
    if (full) fullRef.current?.focus();
  }, [full]);

  /** Other answers may fit, so the message about the line is over. */
  const forget = () => setFull(undefined);

  /** Everything that's missing shows at once. A number it can't read already says so. */
  const isComplete = (isElsewhereFine: boolean) => {
    if (minutes === null) setError(t("time_weeks.hours.needed"));
    if (minutes !== null && isElsewhereFine) return true;
    setProblems((count) => count + 1);
    return false;
  };

  /** `onRefused` answers whether it dealt with the error itself. */
  const run = async (
    name: NonNullable<typeof busy>,
    request: () => Promise<unknown>,
    errorTitle: string,
    onRefused?: (error: unknown) => boolean
  ) => {
    setBusy(name);
    try {
      await request();
      onClose();
    } catch (requestError) {
      if (!onRefused?.(requestError)) showTimeError(errorTitle, requestError, t("client_portal.common.try_again"));
      setBusy(undefined);
    }
  };

  const showSaved = (data: TTimeEntryPayload, isSplit: boolean) => {
    const left = isSplit && full ? full.conflict.left_minutes : 0;
    const duration = formatDuration(data.minutes);
    const message = workItem ? t("time.form.saved_message", { duration, name: workItem }) : duration;
    setToast({
      type: "success",
      title: t("time.form.saved"),
      message:
        full && left > 0
          ? t("budget_limits.split.description", {
              left: formatDuration(left),
              line: full.conflict.line_name,
              rest: formatDuration(full.minutes - left),
            })
          : message,
    });
  };

  const save = (data: TTimeEntryPayload, isSplit = false) =>
    run(
      "save",
      async () => {
        await onSave(data);
        showSaved(data, isSplit);
      },
      failedTitle ?? t("time.form.not_saved"),
      (refusal) => {
        if (!isUsedUp(refusal)) return false;
        setFull({
          conflict: refusal,
          data,
          minutes: data.is_billable ? (data.billable_minutes ?? data.minutes) : data.minutes,
          period: shownLine?.period,
        });
        return true;
      }
    );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // The form can sit inside another form, such as a work item's
    e.stopPropagation();
    if (!isComplete(onCheck?.() ?? true) || minutes === null) return;
    const data: TTimeEntryPayload = {
      minutes,
      date,
      note: note.trim(),
      is_billable: isBillable && !(showsBilled && billed === 0),
      // Left alone, it follows the hours worked
      ...(showsBilled && billed !== initialBilled && { billable_minutes: billed ?? minutes }),
      ...(lineId !== undefined && { service_id: lineId }),
    };
    void save(data);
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
    if (!isComplete(true) || minutes === null) return;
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
    <form ref={formRef} onSubmit={handleSubmit} onChange={forget} noValidate className="flex min-h-0 flex-1 flex-col">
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
                  forget();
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
                  onChange={(day) => {
                    if (!day) return;
                    setDate(toPayloadDate(day));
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
              disabled={isApproved}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {place && (isApproved || !locked) && (
              <LineField
                place={entryPlace}
                current={initial}
                isMoved={isMoved}
                value={lineId}
                onChange={(picked_id) => {
                  setPicked({ place: placeKey, lineId: picked_id });
                  forget();
                }}
              />
            )}
            {clientName && !locked && (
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
            {full && <UsedUpMessage full={full} ref={fullRef} />}
            {info && <p className="text-caption-md-regular text-tertiary">{info}</p>}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {full ? (
          <UsedUpActions
            full={full}
            busy={busy === "save"}
            onSave={(data, isSplit) => void save(data, isSplit)}
            cancelLabel={cancelLabel ?? t("time.form.cancel")}
            onCancel={onClose}
          />
        ) : (
          <>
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
          </>
        )}
      </DialogActions>
    </form>
  );
});

/** Hours, a note and whether the client pays. Used to stop a timer, log time and fix an entry. */
export function TimeFormDialog(
  props: Props & {
    isOpen: boolean;
    /** The button that opened it can be gone by then, so the focus needs another place. */
    onClosed?: () => void;
  }
) {
  const { isOpen, onClosed, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) onClosed?.();
      }}
    >
      <DialogContent size="sm">
        <TimeForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
