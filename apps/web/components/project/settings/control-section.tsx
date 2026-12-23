/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "react-router";
// plane imports
import { useTranslation } from "@plane/i18n";
import { Button } from "@makeplane/propel/components/button";
// components
import { CloseProjectWizard } from "@/components/project-closing/close-wizard";
import { SettingsBoxedControlItem } from "@/components/settings/boxed-control-item";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useProjectClosing } from "@/hooks/use-project-closing";
// local imports
import { DeleteProjectModal } from "../delete-project-modal";

type Props = {
  projectId: string;
};

export const GeneralProjectSettingsControlSection = observer(function GeneralProjectSettingsControlSection(
  props: Props
) {
  const { projectId } = props;
  // states
  const [selectProject, setSelectedProject] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  // params
  const { workspaceSlug } = useParams();
  // store hooks
  const { getProjectById } = useProject();
  const project = getProjectById(projectId);
  // Whether it can be deleted. The dialog waits for the same answer
  const { data: closing, error } = useProjectClosing(workspaceSlug ?? "", selectProject);
  // translation
  const { t } = useTranslation();

  if (!project) return null;

  return (
    <div className="mt-10">
      {workspaceSlug && (
        <CloseProjectWizard
          workspaceSlug={workspaceSlug}
          project={project}
          isOpen={isClosing}
          onClose={() => setIsClosing(false)}
        />
      )}
      <DeleteProjectModal project={project} isOpen={Boolean(selectProject)} onClose={() => setSelectedProject(null)} />
      <div className="rounded-lg border border-subtle bg-layer-2">
        <SettingsBoxedControlItem
          className="rounded-b-none border-0 border-b"
          title={t("project_closing.menu")}
          description={t("project_closing.settings.close_description")}
          control={
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("project_closing.menu")}
              onClick={() => setIsClosing(true)}
            />
          }
        />
        <SettingsBoxedControlItem
          className="rounded-t-none border-0"
          title={t("project_closing.settings.delete")}
          description={t("project_closing.settings.delete_description")}
          control={
            <Button
              variant="danger-outline"
              size="sm"
              stretch="auto"
              label={t("project_closing.settings.delete")}
              loading={!!selectProject && !closing && !error}
              onClick={() => setSelectedProject(project.id)}
            />
          }
        />
      </div>
    </div>
  );
});
