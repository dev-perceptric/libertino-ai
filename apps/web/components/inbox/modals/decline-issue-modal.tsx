/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
// types
import { useTranslation } from "@plane/i18n";
import type { TIssue } from "@plane/types";
// ui
import { ConfirmDialog } from "@plane/blocks/dialog";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useWorkItemClient } from "@/hooks/use-clients";
// services
import { ClientsService } from "@/services/client-portal";
import { showErrorToast } from "@/components/client-portal/team/helper";

const clientsService = new ClientsService();

type Props = {
  data: Partial<TIssue>;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
};

export const DeclineIssueModal = observer(function DeclineIssueModal(props: Props) {
  const { isOpen, onClose, data, onSubmit } = props;
  // states
  const [isDeclining, setIsDeclining] = useState(false);
  const [reason, setReason] = useState("");
  // store hooks
  const { getProjectById } = useProject();
  const { currentWorkspace } = useWorkspace();
  const { t } = useTranslation();
  // derived values
  const projectDetails = data.project_id ? getProjectById(data?.project_id) : undefined;
  const workspaceSlug = currentWorkspace?.slug ?? "";
  const projectId = data.project_id ?? "";
  const { data: client, mutate: mutateClient } = useWorkItemClient(workspaceSlug, projectId, data.id);
  const clientRequest = client?.item?.is_request ? client.item : undefined;

  const handleClose = () => {
    setIsDeclining(false);
    onClose();
  };

  const handleDecline = async () => {
    setIsDeclining(true);
    try {
      if (clientRequest && data.id && reason.trim()) {
        try {
          // Saved first, so the email about the decision can already say why
          const updated = await clientsService.updateWorkItem(workspaceSlug, projectId, data.id, {
            decline_reason: reason.trim(),
          });
          void mutateClient(updated, { revalidate: false });
        } catch (error) {
          showErrorToast(t("client_portal.work_item.not_saved"), error, t("client_portal.common.try_again"));
          return;
        }
      }
      await onSubmit();
      void mutateClient();
    } catch (error) {
      console.error("Failed to decline the intake work item", error);
    } finally {
      setIsDeclining(false);
    }
  };

  return (
    <ConfirmDialog
      handleClose={handleClose}
      handleSubmit={handleDecline}
      isSubmitting={isDeclining}
      isOpen={isOpen}
      title={t("inbox_issue.modals.decline.title")}
      // TODO: Need to translate the confirmation message
      content={
        <>
          Are you sure you want to decline work item{" "}
          <span className="font-medium break-words text-primary">
            {projectDetails?.identifier}-{data?.sequence_id}
          </span>
          {""}? This action cannot be undone.
        </>
      }
      primaryButtonText={{
        loading: t("declining"),
        default: t("decline"),
      }}
    >
      {clientRequest && (
        <TextAreaField
          size="lg"
          label={t("client_portal.work_item.decline_reason", { company: clientRequest.company_name })}
          description={t("client_portal.work_item.decline_reason_description")}
          autoResize
          rows={3}
          maxRows={8}
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
    </ConfirmDialog>
  );
});
