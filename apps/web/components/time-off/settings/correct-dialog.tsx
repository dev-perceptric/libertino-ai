/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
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
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffCorrection, TTimeOffPersonSum, TTimeOffPersonSums } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { parseDay, toPayloadDate, today } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { ChoiceField } from "../choice-field";
import { useKindName } from "../helper";
import { useReloadAll } from "../use-reload";
import { toDays } from "./numbers";

const timeOffService = new TimeOffService();

type TNumbers = { amount: string; carried: string; own: string };

const getNumbers = (sum: TTimeOffPersonSum | undefined): TNumbers => ({
  amount: String(sum?.given ?? ""),
  carried: String(sum?.carried_over ?? ""),
  own: String(sum?.own_per_year ?? ""),
});

type Props = {
  workspaceSlug: string;
  yearStart: string;
  onClose: () => void;
};

const CorrectForm = observer(function CorrectForm(props: Props & { row: TTimeOffPersonSums }) {
  const { workspaceSlug, row, yearStart, onClose } = props;
  // states
  const [kindId, setKindId] = useState(row.sums[0]?.kind.id ?? "");
  const [numbers, setNumbers] = useState(() => getNumbers(row.sums[0]));
  /** The day they started, and the yearly number their share was worked out with. None while that didn't work. */
  const [start, setStart] = useState<{ day: string; own?: string } | null>(null);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ numbers?: string; note?: string }>({});
  const [isSaving, setIsSaving] = useState(false);
  /** The share that's being worked out. Its amount, or nothing when that didn't work. */
  const nextShare = useRef<Promise<string | undefined> | null>(null);
  // hooks
  const { data: userProfile } = useUserProfile();
  const reload = useReloadAll(workspaceSlug);
  const getName = useKindName();
  const { t } = useTranslation();
  // derived values
  const { person, sums } = row;
  const sum = sums.find(({ kind }) => kind.id === kindId);
  const before = getNumbers(sum);

  const change = (changes: Partial<TNumbers>) => {
    setNumbers({ ...numbers, ...changes });
    setErrors({ ...errors, numbers: undefined });
    // A number they type themselves counts more than the share
    if (changes.amount !== undefined) {
      nextShare.current = null;
      if (start) setStart({ ...start, own: numbers.own });
    }
  };

  const getShare = async (day: string): Promise<string | undefined> => {
    try {
      return String(await timeOffService.share(workspaceSlug, kindId, day, toDays(numbers.own)));
    } catch (error) {
      setErrors({ numbers: getErrorMessage(error, t("client_portal.common.try_again")) });
      return undefined;
    }
  };

  /** Their share from that day on: of their own number, or else of everyone's. */
  const fillShare = async (day: string) => {
    const share = getShare(day);
    nextShare.current = share;
    setStart({ day, own: numbers.own });
    const amount = await share;
    // Another day, number or kind was picked in the meantime
    if (nextShare.current !== share) return;
    nextShare.current = null;
    if (amount === undefined) setStart({ day });
    else setNumbers((current) => ({ ...current, amount }));
  };

  const handleStart = (date: Date | null) => {
    if (date) void fillShare(toPayloadDate(date));
  };

  const refreshShare = () => {
    if (start && start.own !== numbers.own) void fillShare(start.day);
  };

  /** Only what changed, or nothing when a number doesn't work. */
  const getChanges = (given = numbers.amount): Partial<TTimeOffCorrection> | undefined => {
    const amount = toDays(given);
    const carried = toDays(numbers.carried);
    const own = numbers.own.trim() ? toDays(numbers.own) : null;
    if (amount === undefined || carried === undefined || own === undefined) return undefined;
    return {
      ...(given === before.amount ? {} : { amount }),
      ...(numbers.carried === before.carried ? {} : { carried_over: carried }),
      ...(numbers.own === before.own ? {} : { own_per_year: own }),
    };
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    let changes = getChanges();
    const found = {
      numbers: changes ? undefined : t("time_off.kinds.number_required"),
      note: note.trim() ? undefined : t("time_off.people.note_required"),
    };
    setErrors(found);
    if (!changes || found.note) return;
    setIsSaving(true);
    // Enter, or a quick click on Save, comes before the new share is there
    refreshShare();
    if (nextShare.current) {
      const share = await nextShare.current;
      changes = share === undefined ? undefined : getChanges(share);
    }
    if (!changes) {
      setIsSaving(false);
      return;
    }
    try {
      await timeOffService.correct(workspaceSlug, {
        ...changes,
        person_id: person.id,
        kind_id: kindId,
        year_start: yearStart,
        note: note.trim(),
      });
      setToast({ type: "success", title: t("time_off.saved"), message: person.name });
      await reload();
      onClose();
    } catch (error) {
      setErrors({ numbers: getErrorMessage(error, t("client_portal.common.try_again")) });
    } finally {
      setIsSaving(false);
    }
  };

  const renderNumber = (name: keyof TNumbers, label: string, hint?: string) => (
    <InputField
      size="lg"
      orientation="vertical"
      name={name}
      inputMode="decimal"
      autoComplete="off"
      label={label}
      hint={hint}
      value={numbers[name]}
      onChange={(e) => change({ [name]: e.target.value })}
      onBlur={name === "own" ? refreshShare : undefined}
    />
  );

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("time_off.people.correct_person", { name: person.name })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5 pb-1">
            {sums.length > 1 && (
              <ChoiceField
                label={t("time_off.form.kind")}
                value={kindId}
                onChange={(id) => {
                  setKindId(id);
                  setNumbers(getNumbers(sums.find(({ kind }) => kind.id === id)));
                  setStart(null);
                  nextShare.current = null;
                }}
                options={sums.map(({ kind }) => ({ value: kind.id, label: getName(kind) }))}
              />
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {renderNumber("amount", t("time_off.sums.given"))}
              {renderNumber("carried", t("time_off.sums.carried"))}
            </div>
            <fieldset>
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t("time_off.people.started_on")}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={start ? parseDay(start.day) : null}
                onChange={handleStart}
                defaultMonth={parseDay(row.joined_on > yearStart ? row.joined_on : today())}
                placeholder={t("time_off.people.started_on_hint")}
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<CalendarOutline />}
              />
            </fieldset>
            {renderNumber("own", t("time_off.people.every_year"), t("time_off.people.every_year_hint"))}
            {errors.numbers && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {errors.numbers}
              </p>
            )}
            <TextAreaField
              size="lg"
              name="note"
              autoResize
              maxRows={6}
              maxLength={500}
              required
              label={t("time_off.people.why")}
              hint={t("time_off.people.why_hint", { name: person.name })}
              value={note}
              error={errors.note}
              onChange={(e) => {
                setNote(e.target.value);
                setErrors({ ...errors, note: undefined });
              }}
            />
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
          label={t("client_portal.common.save")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** Another number of days for one person, with a note they can read. */
export function CorrectDialog(props: Props & { row: TTimeOffPersonSums | undefined }) {
  const { row, ...formProps } = props;

  return (
    <Dialog
      open={Boolean(row)}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">{row && <CorrectForm key={row.person.id} row={row} {...formProps} />}</DialogContent>
    </Dialog>
  );
}
