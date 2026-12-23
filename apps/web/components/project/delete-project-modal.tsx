/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
// Plane imports
import { ConfirmDialog, TypeToConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { IProject, TDeleteRefusal } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { CloseProjectWizard } from "@/components/project-closing/close-wizard";
import { getKnownReason, getRefusalText } from "@/components/project-closing/refusal";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useAppRouter } from "@/hooks/use-app-router";
import { useProjectClosing } from "@/hooks/use-project-closing";

type DeleteProjectModal = {
  isOpen: boolean;
  project: IProject;
  onClose: () => void;
};

export function DeleteProjectModal(props: DeleteProjectModal) {
  const { isOpen, project, onClose } = props;
  // states
  const [refusal, setRefusal] = useState<TDeleteRefusal>({});
  const [openNext, setOpenNext] = useState<"refused" | "close" | undefined>();
  // store hooks
  const { deleteProject } = useProject();
  // plane hooks
  const { t } = useTranslation();
  // router
  const router = useAppRouter();
  const { workspaceSlug, projectId } = useParams();
  // hooks
  // What we know can't work isn't worth typing a name for. Without an answer, deleting it gives one
  const { data: closing, error: closingError } = useProjectClosing(
    workspaceSlug?.toString() ?? "",
    isOpen ? project.id : null
  );
  // derived values
  const isArchived = !!project.archived_at;
  const isRefused = !!closing && !!getKnownReason(closing);

  const refuse = (reason: TDeleteRefusal): void => {
    onClose();
    if (isArchived) {
      // Closing it is all we could suggest, and that's done
      setToast({
        type: "info",
        title: t("project_closing.delete.refused_title"),
        message: getRefusalText(t, "delete", reason, true),
      });
      return;
    }
    setRefusal(reason);
    setOpenNext("refused");
  };
  const latestRefuse = useRef(refuse);
  useEffect(() => {
    latestRefuse.current = refuse;
  });
  useEffect(() => {
    if (isOpen && isRefused && closing) latestRefuse.current({ blocked_by: closing.blocked_by });
  }, [closing, isOpen, isRefused]);

  const onSubmit = async () => {
    if (!workspaceSlug) return;

    try {
      await deleteProject(workspaceSlug.toString(), project.id);
      if (projectId && projectId.toString() === project.id) router.push(`/${workspaceSlug}/projects`);
      onClose();
      setToast({
        type: "success",
        title: t("toast.success"),
        message: t("project_settings.general.delete_project.success_message"),
      });
    } catch (error) {
      const reason = (error as TDeleteRefusal | undefined) ?? {};
      if (reason.blocked_by) refuse(reason);
      else showErrorToast(t("project_closing.delete.failed"), error, t("something_went_wrong_please_try_again"));
    }
  };

  return (
    <>
      <TypeToConfirmDialog
        isOpen={isOpen && !isRefused && (!!closing || !!closingError)}
        onClose={onClose}
        onConfirm={onSubmit}
        title={t("project_settings.general.delete_project.title")}
        description={t("project_settings.general.delete_project.confirm_description", {
          projectName: project?.name ?? "",
        })}
        fields={[
          {
            name: "projectName",
            label: t("project_settings.general.confirm_project_name_label"),
            expectedValue: project?.name ?? "",
          },
        ]}
        confirmLabel={t("project_settings.general.delete_project.title")}
        loadingLabel={t("deleting")}
      />
      <ConfirmDialog
        variant="primary"
        isOpen={openNext === "refused"}
        handleClose={() => setOpenNext(undefined)}
        handleSubmit={() => setOpenNext("close")}
        isSubmitting={false}
        title={t("project_closing.delete.refused_title")}
        content={getRefusalText(t, "delete", refusal, isArchived)}
        primaryButtonText={{ default: t("project_closing.menu") }}
      />
      {workspaceSlug && (
        <CloseProjectWizard
          workspaceSlug={workspaceSlug.toString()}
          project={project}
          isOpen={openNext === "close"}
          onClose={() => setOpenNext(undefined)}
        />
      )}
    </>
  );
}
