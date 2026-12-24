/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TEntryApproval, TTimeEntry } from "@plane/types";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { showTimeError, useDuration } from "./helper";
import type { TTimeWork } from "./project-and-item";
import { ProjectAndItem } from "./project-and-item";
import { SentBackNote } from "./sent-back-note";
import { TimeFormDialog } from "./time-form-dialog";

const timeTrackingService = new TimeTrackingService();

/** What saving does to time that needs a yes. */
const INFO: Readonly<Record<TEntryApproval, string | undefined>> = {
  open: undefined,
  approved: undefined,
  waiting: "time_weeks.entry.waiting_info",
  sent_back: "time_weeks.entry.sent_back_info",
};

/** Change or delete an entry. People get this for their own time, admins for everyone's. */
export function EntryActions(props: { workspaceSlug: string; entry: TTimeEntry; clientName: string | null }) {
  const { workspaceSlug, entry, clientName } = props;
  // states
  const [open, setOpen] = useState<"edit" | "delete" | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  const [moved, setMoved] = useState<TTimeWork | undefined>();
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const work = moved ?? {
    projectId: entry.project_id,
    item: entry.issue_id ? { id: entry.issue_id, label: entry.work_item } : null,
  };
  const isMoved = work.projectId !== entry.project_id || (work.item?.id ?? null) !== entry.issue_id;

  const closeEdit = () => {
    setOpen(undefined);
    setMoved(undefined);
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await timeTrackingService.deleteEntry(workspaceSlug, entry.id);
      setOpen(undefined);
      void reloadTime();
    } catch (error) {
      showTimeError(t("time.remove.failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  // Approved hours can still move to another line or work item. Other locks hold everything but the note
  const canMove = !entry.locked || entry.locked.reason === "approved";
  const info = INFO[entry.approval];
  // Only told to people who see the money
  const { invoice_id: invoiceId, number: invoiceNumber } = entry.locked?.params ?? {};

  if (!entry.can_edit) return null;

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={t("aria_labels.common.more_actions")}
              icon={<Icon icon={MoreHorizontalOutline} />}
            />
          }
        />
        <MenuContent side="bottom" align="end">
          <MenuItem icon={<Icon icon={EditOutline} />} label={t("time.form.edit")} onClick={() => setOpen("edit")} />
          {!entry.locked && (
            <MenuItem
              variant="danger"
              icon={<Icon icon={DeleteOutline} />}
              label={t("time.remove.action")}
              onClick={() => setOpen("delete")}
            />
          )}
        </MenuContent>
      </Menu>
      <TimeFormDialog
        isOpen={open === "edit"}
        title={t("time.form.edit")}
        // Without its work item, this is all that's left of it
        workItem={entry.issue_id ? undefined : entry.work_item || undefined}
        clientName={isMoved ? undefined : clientName}
        initial={entry}
        isMoved={isMoved}
        place={
          work.projectId
            ? { workspaceSlug, projectId: work.projectId, issueId: work.item?.id ?? null, userId: entry.user_id }
            : undefined
        }
        locked={entry.locked}
        info={info && t(info)}
        onClose={closeEdit}
        onSave={async (data) => {
          await timeTrackingService.updateEntry(workspaceSlug, entry.id, {
            ...data,
            ...(isMoved && work.projectId && { project_id: work.projectId, issue_id: work.item?.id ?? null }),
          });
          void reloadTime();
        }}
      >
        {entry.sent_back_note && <SentBackNote note={entry.sent_back_note} />}
        {invoiceId && invoiceNumber && (
          <Link
            href={`/${workspaceSlug}/invoices/${invoiceId}/`}
            className="w-fit rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {t("invoices.time.open", { number: invoiceNumber })}
          </Link>
        )}
        {canMove && (
          <ProjectAndItem workspaceSlug={workspaceSlug} personId={entry.user_id} value={work} onChange={setMoved} />
        )}
      </TimeFormDialog>
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("time.remove.title")}
        content={t("time.remove.description", { duration: formatDuration(entry.minutes) })}
        primaryButtonText={{ loading: t("time.remove.action"), default: t("time.remove.action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleDelete}
      />
    </>
  );
}
