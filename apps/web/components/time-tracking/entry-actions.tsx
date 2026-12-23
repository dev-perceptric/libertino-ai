/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { showTimeError, useDuration } from "./helper";
import { InvoicedEntryActions } from "./invoiced-entry-actions";
import { TimeFormDialog } from "./time-form-dialog";

const timeTrackingService = new TimeTrackingService();

/** Change or delete an entry. People get this for their own time, admins for everyone's. */
export function EntryActions(props: { workspaceSlug: string; entry: TTimeEntry; clientName: string | null }) {
  const { workspaceSlug, entry, clientName } = props;
  // states
  const [open, setOpen] = useState<"edit" | "delete" | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();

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

  if (!entry.can_edit) return null;
  if (entry.is_invoiced) return <InvoicedEntryActions workspaceSlug={workspaceSlug} entry={entry} />;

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
          <MenuItem
            variant="danger"
            icon={<Icon icon={DeleteOutline} />}
            label={t("time.remove.action")}
            onClick={() => setOpen("delete")}
          />
        </MenuContent>
      </Menu>
      <TimeFormDialog
        isOpen={open === "edit"}
        title={t("time.form.edit")}
        workItem={entry.work_item}
        clientName={clientName}
        initial={entry}
        place={
          entry.issue_id && entry.project_id
            ? { workspaceSlug, projectId: entry.project_id, issueId: entry.issue_id }
            : undefined
        }
        onClose={() => setOpen(undefined)}
        onSave={async (data) => {
          await timeTrackingService.updateEntry(workspaceSlug, entry.id, data);
          void reloadTime();
        }}
      />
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
