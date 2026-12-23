/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
// components
import { showTimeError } from "@/components/time-tracking/helper";
import { HoursField } from "@/components/time-tracking/hours-field";
import { LineField } from "@/components/time-tracking/line-field";
import type { TTimeWork } from "@/components/time-tracking/project-and-item";
import { ProjectAndItem } from "@/components/time-tracking/project-and-item";
import { SentBackNote } from "@/components/time-tracking/sent-back-note";
import { useEntryPlace } from "@/components/time-tracking/use-entry-place";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import type { getSentBack } from "./helper";
import { useRowName, useWeekDates } from "./helper";

const timeTrackingService = new TimeTrackingService();

const LONGEST_NOTE = 500;

type TItem = ReturnType<typeof getSentBack>[number];

type TFix = {
  minutes: number | null;
  note: string;
  work: TTimeWork;
  /** Undefined while nobody picked another line. */
  lineId?: string | null;
};

const getOld = ({ row, entry }: TItem): TFix => ({
  minutes: entry.minutes,
  note: entry.note,
  work: { projectId: row.project_id, item: row.issue_id ? { id: row.issue_id, label: row.work_item } : null },
});

const isMoved = ({ row }: TItem, { work }: TFix) =>
  work.projectId !== row.project_id || (work.item?.id ?? null) !== row.issue_id;

/** What someone changed, as the server takes it. Empty hours are a change too, though they can't be saved. */
const getChanges = (item: TItem, fix: TFix) => {
  const { row, entry } = item;
  const { minutes, note, work, lineId } = fix;
  const hasMoved = isMoved(item, fix);
  return {
    ...(minutes !== entry.minutes && { minutes: minutes ?? 0 }),
    ...(note.trim() !== entry.note && { note: note.trim() }),
    ...(hasMoved && work.projectId && { project_id: work.projectId, issue_id: work.item?.id ?? null }),
    ...(lineId !== undefined && (hasMoved || lineId !== row.service_id) && { service_id: lineId }),
  };
};

type TSentBackItemProps = {
  workspaceSlug: string;
  item: TItem;
  fix: TFix;
  isChecked: boolean;
  onChange: (values: Partial<TFix>) => void;
};

function SentBackItem(props: TSentBackItemProps) {
  const { workspaceSlug, item, fix, isChecked, onChange } = props;
  const { row, date, entry } = item;
  const { minutes, note, work, lineId } = fix;
  // hooks
  const { t } = useTranslation();
  const { formatLong } = useWeekDates();
  const getName = useRowName();
  const place = useEntryPlace(
    work.projectId ? { workspaceSlug, projectId: work.projectId, issueId: work.item?.id ?? null } : undefined,
    date
  );

  return (
    <li className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-body-xs-medium break-words text-primary">{getName(row)}</span>
        <span className="text-caption-md-regular text-tertiary">
          {[row.project_name, row.line_name, formatLong(date)].filter(Boolean).join(", ")}
        </span>
      </div>
      {entry.sent_back_note && <SentBackNote note={entry.sent_back_note} />}
      <div className="grid gap-3 md:grid-cols-2">
        <ProjectAndItem
          workspaceSlug={workspaceSlug}
          value={work}
          // A line for one work item says nothing about the next one
          onChange={(next) => onChange({ work: next, lineId: undefined })}
        />
        <LineField
          place={place}
          current={row}
          isMoved={isMoved(item, fix)}
          value={lineId}
          onChange={(picked) => onChange({ lineId: picked })}
        />
      </div>
      <div className="flex flex-col gap-3 md:flex-row">
        <div className="md:w-40">
          <HoursField
            name={`hours-${entry.id}`}
            label={t("time.form.hours")}
            value={minutes}
            error={isChecked && minutes === null ? t("time_weeks.hours.needed") : undefined}
            onChange={(value) => onChange({ minutes: value })}
          />
        </div>
        <div className="min-w-0 flex-1">
          <InputField
            size="lg"
            orientation="vertical"
            name={`note-${entry.id}`}
            autoComplete="off"
            label={t("time.form.note")}
            placeholder={t("time.form.note_placeholder")}
            maxLength={LONGEST_NOTE}
            value={note}
            onChange={(event) => onChange({ note: event.target.value })}
          />
        </div>
      </div>
    </li>
  );
}

type Props = {
  workspaceSlug: string;
  items: TItem[];
  /** Some hours of this week don't have to change. */
  isRestApproved: boolean;
  onReload: () => Promise<void>;
  /** Sends the whole week again. */
  onSend: () => Promise<void>;
  /** Whether something here would be lost when someone leaves. */
  onUnsavedChange: (hasUnsaved: boolean) => void;
};

/** What came back, with what to change and the fields right there. */
export function SentBackList(props: Props) {
  const { workspaceSlug, items, isRestApproved, onReload, onSend, onUnsavedChange } = props;
  // states
  const [fixes, setFixes] = useState<Readonly<Record<string, TFix>>>({});
  const [isChecked, setIsChecked] = useState(false);
  const [isSending, setIsSending] = useState(false);
  // hooks
  const { t } = useTranslation();
  // derived values
  const getFix = (item: TItem, from = fixes): TFix => from[item.entry.id] ?? getOld(item);
  const changed = items
    .map((item) => ({ item, changes: getChanges(item, getFix(item)) }))
    .filter(({ changes }) => Object.keys(changes).length > 0);
  const hasUnsaved = changed.length > 0;

  useEffect(() => {
    onUnsavedChange(hasUnsaved);
    return () => onUnsavedChange(false);
  }, [hasUnsaved, onUnsavedChange]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsChecked(true);
    if (items.some((item) => getFix(item).minutes === null)) return;
    setIsSending(true);
    try {
      for (const { item, changes } of changed) {
        // One after another. When one fails, nothing is sent and everything typed stays
        // eslint-disable-next-line no-await-in-loop
        await timeTrackingService.updateEntry(workspaceSlug, item.entry.id, changes);
      }
      await onSend();
    } catch (error) {
      showTimeError(t("time_weeks.sent_back.failed"), error, t("time_weeks.week.no_connection"));
      void onReload();
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit(event)}
      className="overflow-hidden rounded-lg border border-warning-strong"
    >
      <h2 className="border-b border-subtle bg-warning-subtle px-4 py-2.5 text-body-sm-medium text-primary">
        {t(isRestApproved ? "time_weeks.state.sent_back" : "time_weeks.sent_back.title", { count: items.length })}
      </h2>
      <ul className="divide-y divide-subtle">
        {items.map((item) => (
          <SentBackItem
            key={item.entry.id}
            workspaceSlug={workspaceSlug}
            item={item}
            fix={getFix(item)}
            isChecked={isChecked}
            onChange={(values) =>
              setFixes((current) => ({ ...current, [item.entry.id]: { ...getFix(item, current), ...values } }))
            }
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle px-4 py-3">
        <p className="text-caption-md-regular text-tertiary">{t("time_weeks.sent_back.hint")}</p>
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time_weeks.sent_back.action")}
          loading={isSending}
        />
      </div>
    </form>
  );
}
