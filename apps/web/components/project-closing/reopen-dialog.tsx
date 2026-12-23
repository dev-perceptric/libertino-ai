/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useProjectClosing } from "@/hooks/use-project-closing";

type Props = {
  workspaceSlug: string;
  project: { id: string; name: string };
  isOpen: boolean;
  onClose: () => void;
};

/** Opens a closed project again. */
export const ReopenProjectDialog = observer(function ReopenProjectDialog(props: Props) {
  const { workspaceSlug, project, isOpen, onClose } = props;
  // states
  const [isSubmitting, setIsSubmitting] = useState(false);
  // hooks
  const { reopen } = useProjectClosing(workspaceSlug, isOpen ? project.id : null);
  const { t } = useTranslation();

  const handleSubmit = async (): Promise<void> => {
    setIsSubmitting(true);
    try {
      await reopen();
      setToast({
        type: "success",
        title: t("project_closing.reopen.done_title"),
        message: t("project_closing.reopen.done", { project: project.name }),
      });
      onClose();
    } catch (error) {
      showErrorToast(t("project_closing.reopen.failed"), error, t("client_portal.common.try_again"));
    }
    setIsSubmitting(false);
  };

  return (
    <ConfirmDialog
      variant="primary"
      isOpen={isOpen}
      handleClose={onClose}
      handleSubmit={handleSubmit}
      isSubmitting={isSubmitting}
      title={t("project_closing.reopen.title", { project: project.name })}
      content={t("project_closing.reopen.description")}
      primaryButtonText={{
        loading: t("project_closing.reopen.action"),
        default: t("project_closing.reopen.action"),
      }}
    />
  );
});
