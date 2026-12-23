/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { v4 as uuidv4 } from "uuid";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Popover, PopoverContent } from "@makeplane/propel/components/popover";
import { TextButton } from "@makeplane/propel/components/text-button";
import { DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek, TWeekEntry } from "@plane/types";
// components
import { getTimeError, toHoursText, useLockWords } from "@/components/time-tracking/helper";
import { HoursField } from "@/components/time-tracking/hours-field";
import { saveNewEntry } from "@/components/time-tracking/save-new-entry";
import { SentBackNote } from "@/components/time-tracking/sent-back-note";
import { useEntryPlace } from "@/components/time-tracking/use-entry-place";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import type { TCellPlace } from "./helper";
import { getCell, useRowName, useWeekDates } from "./helper";

const timeTrackingService = new TimeTrackingService();

const LONGEST_NOTE = 500;

type TShownEntry = {
  id: string;
  minutes: number | null;
  note: string;
  /** Empty: as many as were worked. */
  billed: number | null;
  /** How it was. Empty for one that was just added. */
  before?: TWeekEntry;
};

const toShown = (entry: TWeekEntry): TShownEntry => ({
  id: entry.id,
  minutes: entry.minutes,
  note: entry.note,
  billed: entry.is_billable && entry.billable_minutes === entry.minutes ? null : entry.billable_minutes,
  before: entry,
});

const getNew = (): TShownEntry => ({ id: uuidv4(), minutes: null, note: "", billed: null });

type Props = {
  workspaceSlug: string;
  week: TTimeWeek;
  place: TCellPlace;
  userId?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
};

function EntriesForm(props: Props) {
  const { workspaceSlug, week, place, userId, onClose, onSaved } = props;
  const { row, date } = place;
  // states
  const [entries, setEntries] = useState<TShownEntry[]>(() => {
    const shown = (getCell(place)?.entries ?? []).map(toShown);
    return shown.length ? shown : [getNew()];
  });
  const [removed, setRemoved] = useState<string[]>([]);
  const [isChecked, setIsChecked] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // refs
  // What went through already, for when a later one fails
  const done = useRef(new Set<string>());
  // hooks
  const { t } = useTranslation();
  const getLockWords = useLockWords();
  const { choices, client } = useEntryPlace(
    { workspaceSlug, projectId: row.project_id, issueId: row.issue_id, userId },
    date
  );
  // derived values
  const line = choices?.lines.find(({ id }) => id === row.service_id);
  const canBill = Boolean(choices?.can_bill && (client ?? line?.client_name));
  const canAdd = week.can_edit && row.canOpen && (!row.work_item || row.issue_id !== null);

  const change = (id: string, values: Partial<TShownEntry>) => {
    done.current.delete(id);
    setEntries((current) => current.map((entry) => (entry.id === id ? { ...entry, ...values } : entry)));
  };

  const remove = (entry: TShownEntry) => {
    setEntries((current) => current.filter(({ id }) => id !== entry.id));
    if (entry.before) setRemoved((current) => [...current, entry.id]);
  };

  const saveEntry = async ({ id, minutes, note, billed, before }: TShownEntry) => {
    if (minutes === null) return;
    const billing = { is_billable: billed !== 0, ...(billed !== null && { billable_minutes: billed }) };
    if (!before) {
      await saveNewEntry(workspaceSlug, {
        id,
        project_id: row.project_id,
        issue_id: row.issue_id,
        service_id: row.service_id,
        date,
        minutes,
        note: note.trim(),
        ...billing,
        ...(userId && { user_id: userId }),
      });
      return;
    }
    const old = toShown(before);
    const changes = {
      ...(minutes !== old.minutes && { minutes }),
      ...(note.trim() !== old.note && { note: note.trim() }),
      ...(billed !== old.billed && { is_billable: billed !== 0, billable_minutes: billed ?? minutes }),
    };
    if (Object.keys(changes).length) await timeTrackingService.updateEntry(workspaceSlug, id, changes);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsChecked(true);
    if (entries.some(({ minutes }) => minutes === null)) return;
    setIsSaving(true);
    setError(undefined);
    const steps = [
      ...removed.map((id) => ({ id, run: () => timeTrackingService.deleteEntry(workspaceSlug, id) })),
      ...entries.map((entry) => ({ id: entry.id, run: () => saveEntry(entry) })),
    ];
    try {
      for (const { id, run } of steps) {
        if (done.current.has(id)) continue;
        // One after another, and it stops at the first that fails. What's left stays here
        // eslint-disable-next-line no-await-in-loop
        await run();
        done.current.add(id);
      }
      onClose();
    } catch (saveError) {
      setError(getTimeError(saveError) ?? t("time_weeks.week.no_connection"));
      setIsSaving(false);
    }
    void onSaved();
  };

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex w-72 flex-col gap-4">
      <ul className="flex max-h-80 flex-col divide-y divide-subtle overflow-y-auto">
        {entries.map((entry, index) => {
          const { before } = entry;
          const isFixed = Boolean(before && (before.locked || !before.can_edit));
          const lock = before?.locked && getLockWords(before.locked);
          return (
            <li key={entry.id} className="flex flex-col gap-3 px-0.5 py-4 first:pt-0.5 last:pb-0.5">
              {before?.sent_back_note && <SentBackNote note={before.sent_back_note} />}
              {lock && (
                <p className="text-caption-md-regular text-secondary">
                  {lock.text} {lock.opens}
                </p>
              )}
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <HoursField
                    name={`hours-${index}`}
                    label={t("time.form.hours")}
                    value={entry.minutes}
                    disabled={isFixed}
                    error={isChecked && entry.minutes === null ? t("time_weeks.hours.needed") : undefined}
                    onChange={(minutes) => change(entry.id, { minutes })}
                  />
                </div>
                {canBill && (
                  <div className="min-w-0 flex-1">
                    <HoursField
                      name={`billed-${index}`}
                      label={t("budgets.entry.billed_hours")}
                      placeholder={toHoursText(entry.minutes)}
                      allowsNothing
                      disabled={isFixed}
                      value={entry.billed}
                      onChange={(billed) => change(entry.id, { billed })}
                    />
                  </div>
                )}
                {!isFixed && entries.length + removed.length > 1 && (
                  <span className="pt-6.5">
                    <IconButton
                      variant="ghost"
                      size="md"
                      aria-label={t("time_weeks.week.delete_entry", { number: index + 1 })}
                      icon={<Icon icon={DeleteOutline} />}
                      onClick={() => remove(entry)}
                    />
                  </span>
                )}
              </div>
              <InputField
                size="lg"
                orientation="vertical"
                name={`note-${index}`}
                autoComplete="off"
                label={t("time.form.note")}
                placeholder={t("time.form.note_placeholder")}
                maxLength={LONGEST_NOTE}
                disabled={isFixed}
                value={entry.note}
                onChange={(event) => change(entry.id, { note: event.target.value })}
              />
            </li>
          );
        })}
      </ul>
      {entries.length === 0 && (
        <p className="text-body-xs-regular text-secondary">{t("time_weeks.week.all_deleted")}</p>
      )}
      {canAdd && (
        <span className="self-start">
          <TextButton
            size="md"
            variant="primary"
            label={t("time_weeks.week.add_another")}
            onClick={() => setEntries((current) => [...current, getNew()])}
          />
        </span>
      )}
      {error && (
        <p role="alert" className="text-body-xs-regular text-danger-primary">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time_weeks.common.save")}
          loading={isSaving}
        />
      </div>
    </form>
  );
}

/** Every entry behind a cell, with its note and the hours to bill. */
export function CellEntries(props: Omit<Props, "place"> & { place: TCellPlace | undefined; cellId: string }) {
  const { place, cellId, ...formProps } = props;
  // hooks
  const { t } = useTranslation();
  const { formatLong } = useWeekDates();
  const getName = useRowName();
  const getField = () => document.getElementById(cellId);

  return (
    <Popover open={place !== undefined} onOpenChange={(open) => !open && formProps.onClose()}>
      <PopoverContent
        variant="rich"
        side="bottom"
        align="end"
        anchor={getField}
        // Back to the cell, so the keyboard goes on from there
        finalFocus={() => getField() ?? true}
        aria-label={place ? `${getName(place.row)}, ${formatLong(place.date)}` : t("time.form.edit")}
      >
        {place && <EntriesForm {...formProps} key={cellId} place={place} />}
      </PopoverContent>
    </Popover>
  );
}
