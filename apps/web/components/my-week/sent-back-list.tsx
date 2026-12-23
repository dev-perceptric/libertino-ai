/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { keyBy } from "lodash-es";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
// components
import { showTimeError } from "@/components/time-tracking/helper";
import { HoursField } from "@/components/time-tracking/hours-field";
import type { TTimeWork } from "@/components/time-tracking/project-and-item";
import { ProjectAndItem } from "@/components/time-tracking/project-and-item";
import { SentBackNote } from "@/components/time-tracking/sent-back-note";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import type { getSentBack } from "./helper";
import { useRowName, useWeekDates } from "./helper";

const timeTrackingService = new TimeTrackingService();

const LONGEST_NOTE = 500;

type TFix = { minutes: number | null; note: string; work: TTimeWork };

type Props = {
  workspaceSlug: string;
  items: ReturnType<typeof getSentBack>;
  /** Some hours of this week don't have to change. */
  isRestApproved: boolean;
  onReload: () => Promise<void>;
  /** Sends the whole week again. */
  onSend: () => Promise<void>;
};

/** What came back, with what to change and the fields right there. */
export function SentBackList(props: Props) {
  const { workspaceSlug, items, isRestApproved, onReload, onSend } = props;
  // states
  const [fixes, setFixes] = useState<Readonly<Record<string, TFix>>>({});
  const [isChecked, setIsChecked] = useState(false);
  const [isSending, setIsSending] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { formatLong } = useWeekDates();
  const getName = useRowName();
  // derived values
  const byId = keyBy(items, ({ entry }) => entry.id);
  const getFix = (id: string): TFix => {
    const { entry, row } = byId[id] ?? {};
    return (
      fixes[id] ?? {
        minutes: entry?.minutes ?? null,
        note: entry?.note ?? "",
        work: {
          projectId: row?.project_id ?? null,
          item: row?.issue_id ? { id: row.issue_id, label: row.work_item } : null,
        },
      }
    );
  };
  const change = (id: string, values: Partial<TFix>) => setFixes({ ...fixes, [id]: { ...getFix(id), ...values } });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsChecked(true);
    const changed = items.filter(({ entry }) => fixes[entry.id]);
    if (changed.some(({ entry }) => getFix(entry.id).minutes === null)) return;
    setIsSending(true);
    try {
      for (const { entry, row } of changed) {
        const { minutes, note, work } = getFix(entry.id);
        const issueId = work.item?.id ?? null;
        const isMoved = work.projectId !== row.project_id || issueId !== row.issue_id;
        if (minutes === null) continue;
        // One after another. When one fails, nothing is sent and everything typed stays
        // eslint-disable-next-line no-await-in-loop
        await timeTrackingService.updateEntry(workspaceSlug, entry.id, {
          ...(minutes !== entry.minutes && { minutes }),
          ...(note.trim() !== entry.note && { note: note.trim() }),
          ...(isMoved && work.projectId && { project_id: work.projectId, issue_id: issueId }),
        });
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
        {items.map(({ row, date, entry }) => {
          const { minutes, note, work } = getFix(entry.id);
          return (
            <li key={entry.id} className="flex flex-col gap-3 px-4 py-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-body-xs-medium break-words text-primary">{getName(row)}</span>
                <span className="text-caption-md-regular text-tertiary">
                  {row.project_name}, {formatLong(date)}
                </span>
              </div>
              {entry.sent_back_note && <SentBackNote note={entry.sent_back_note} />}
              <div className="grid gap-3 md:grid-cols-2">
                <ProjectAndItem
                  workspaceSlug={workspaceSlug}
                  value={work}
                  onChange={(next) => change(entry.id, { work: next })}
                />
              </div>
              <div className="flex flex-col gap-3 md:flex-row">
                <div className="md:w-40">
                  <HoursField
                    name={`hours-${entry.id}`}
                    label={t("time.form.hours")}
                    value={minutes}
                    error={isChecked && minutes === null ? t("time_weeks.hours.needed") : undefined}
                    onChange={(value) => change(entry.id, { minutes: value })}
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
                    onChange={(event) => change(entry.id, { note: event.target.value })}
                  />
                </div>
              </div>
            </li>
          );
        })}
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
