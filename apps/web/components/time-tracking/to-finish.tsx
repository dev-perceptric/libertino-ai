/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { DeleteOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TUnfinishedTime } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
import { useUnfinishedTime } from "@/hooks/use-time-weeks";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { showTimeError, useDuration } from "./helper";
import type { TTimeWork } from "./project-and-item";
import { NO_WORK, ProjectAndItem } from "./project-and-item";
import { TimeFormDialog } from "./time-form-dialog";

const timeWeeksService = new TimeWeeksService();

/** One timer that was stopped, with the form that says what it was for. */
function UnfinishedRow(props: { workspaceSlug: string; row: TUnfinishedTime }) {
  const { workspaceSlug, row } = props;
  // states
  const [open, setOpen] = useState<"finish" | "delete" | undefined>();
  const [work, setWork] = useState<TTimeWork>(NO_WORK);
  const [error, setError] = useState<string | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const formatDuration = useDuration();
  // derived values
  const hours = formatDuration(row.minutes);
  const name = row.note || t("time_weeks.entry.no_note");
  const close = () => {
    setOpen(undefined);
    setError(undefined);
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await timeWeeksService.throwUnfinishedAway(workspaceSlug, row.id);
      close();
      await reloadTime();
    } catch (deleteError) {
      showTimeError(t("time.remove.failed"), deleteError, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
      <span className="w-28 shrink-0 text-body-xs-regular text-secondary">{formatDate(row.day)}</span>
      <span className="w-16 shrink-0 text-body-xs-medium text-primary tabular-nums">{hours}</span>
      <span
        className={
          row.note
            ? "min-w-32 flex-1 text-body-xs-regular break-words text-primary"
            : "min-w-32 flex-1 text-body-xs-regular text-tertiary"
        }
      >
        {name}
      </span>
      <span className="ml-auto flex items-center gap-1">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time_weeks.to_finish.finish")}
          aria-label={t("time_weeks.to_finish.finish_name", { name, hours })}
          onClick={() => setOpen("finish")}
        />
        <IconButton
          variant="ghost"
          size="md"
          aria-label={t("time_weeks.to_finish.delete_name", { name, hours })}
          icon={<Icon icon={DeleteOutline} />}
          onClick={() => setOpen("delete")}
        />
      </span>
      <TimeFormDialog
        isOpen={open === "finish"}
        title={t("time_weeks.to_finish.title")}
        initial={{ minutes: row.minutes, date: row.day, note: row.note, is_billable: true }}
        place={
          work.projectId ? { workspaceSlug, projectId: work.projectId, issueId: work.item?.id ?? null } : undefined
        }
        onClose={close}
        onCheck={() => {
          if (!work.projectId) setError(t("time_weeks.work.project_required"));
          return Boolean(work.projectId);
        }}
        onSave={async (data) => {
          if (!work.projectId) return;
          await timeWeeksService.finish(workspaceSlug, row.id, {
            ...data,
            project_id: work.projectId,
            issue_id: work.item?.id ?? null,
          });
          void reloadTime();
        }}
      >
        <ProjectAndItem
          workspaceSlug={workspaceSlug}
          value={work}
          onChange={(next) => {
            setWork(next);
            setError(undefined);
          }}
          error={error}
        />
      </TimeFormDialog>
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("time.remove.title")}
        content={t("time_weeks.to_finish.delete_description", { hours })}
        primaryButtonText={{ loading: t("time.remove.action"), default: t("time.remove.action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isDeleting}
        handleClose={close}
        handleSubmit={handleDelete}
      />
    </li>
  );
}

/** Timers that were stopped before anyone said what they were for. Nothing once they're all done. */
export function ToFinish(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { data } = useUnfinishedTime(workspaceSlug);
  const { t } = useTranslation();

  if (!data?.total) return null;
  return (
    <section
      aria-label={t("time_weeks.to_finish.label")}
      className="overflow-hidden rounded-lg border border-warning-strong"
    >
      <h2 className="border-b border-subtle bg-warning-subtle px-4 py-2.5 text-body-sm-medium text-primary">
        {t("time_weeks.to_finish.count", { count: data.total })}
      </h2>
      <ul className="divide-y divide-subtle">
        {data.results.map((row) => (
          <UnfinishedRow key={row.id} workspaceSlug={workspaceSlug} row={row} />
        ))}
      </ul>
    </section>
  );
}
