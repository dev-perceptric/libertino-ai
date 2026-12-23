/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TProjectOverview, TProjectUpdate } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { AIMark } from "@/components/ai/ai-mark";
import { showTimeError } from "@/components/time-tracking/helper";
// services
import { ProjectOverviewService } from "@/services/project/project-overview.service";
// local imports
import { HealthBadge } from "./health-badge";
import { useDates } from "./helper";
import { UpdateDialog } from "./update-dialog";

const projectOverviewService = new ProjectOverviewService();

type Props = {
  workspaceSlug: string;
  projectId: string;
  projectName: string;
  clients: TProjectOverview["clients"];
  update: TProjectUpdate;
  onChanged: () => void;
};

export function UpdateCard(props: Props) {
  const { workspaceSlug, projectId, projectName, clients, update, onChanged } = props;
  // states
  const [open, setOpen] = useState<"edit" | "delete" | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { formatAgo } = useDates();
  // derived values
  const client = clients.find(({ id }) => id === update.company_id);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await projectOverviewService.deleteUpdate(workspaceSlug, projectId, update.id);
      setOpen(undefined);
      onChanged();
    } catch (error) {
      showTimeError(t("project_overview.updates.delete_failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-subtle p-3">
      <div className="flex items-center gap-2">
        <Avatar size="xs" src={getFileURL(update.author_avatar ?? "")} alt={update.author} />
        <span className="min-w-0 flex-1 truncate text-body-xs-medium text-primary">{update.author}</span>
        <HealthBadge health={update.health} />
        {update.can_edit && (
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
              <MenuItem
                icon={<Icon icon={EditOutline} />}
                label={t("project_overview.updates.edit")}
                onClick={() => setOpen("edit")}
              />
              <MenuItem
                variant="danger"
                icon={<Icon icon={DeleteOutline} />}
                label={t("project_overview.updates.delete")}
                onClick={() => setOpen("delete")}
              />
            </MenuContent>
          </Menu>
        )}
      </div>
      <p className="text-body-xs-regular break-words whitespace-pre-wrap text-primary">{update.text}</p>
      <span className="text-caption-md-regular text-tertiary">
        {formatAgo(update.created_at)}
        {" · "}
        {client
          ? t("project_overview.updates.client_sees", { client: client.name })
          : t("project_overview.updates.team_only")}
      </span>
      {update.written_with_ai && <AIMark />}
      <UpdateDialog
        isOpen={open === "edit"}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        projectName={projectName}
        clients={clients}
        health={update.health}
        update={update}
        onClose={() => setOpen(undefined)}
        onSaved={onChanged}
      />
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("project_overview.updates.delete_title")}
        content={t("project_overview.updates.delete_description")}
        primaryButtonText={{ loading: t("time.remove.action"), default: t("time.remove.action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleDelete}
      />
    </li>
  );
}
