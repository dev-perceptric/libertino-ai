/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ComponentProps } from "react";
import { observer } from "mobx-react";
// components
import { NewProjectWizard } from "@/components/project-templates/new-project-wizard";
// hooks
import { useProjectTemplates } from "@/hooks/use-project-templates";
// local imports
import { BlankProjectModal } from "./blank-project-modal";

type Props = ComponentProps<typeof BlankProjectModal>;

/**
 * Asks what kind of project to start. An empty one has its own form, which also opens right away when there's nothing
 * to pick from.
 */
export const CreateProjectModal = observer(function CreateProjectModal(props: Props) {
  const { isOpen, onClose, setToFavorite, workspaceSlug, data } = props;
  // states
  const [isBlank, setIsBlank] = useState(false);
  // hooks
  const { canUse, data: templates, error } = useProjectTemplates(workspaceSlug, false, isOpen);
  // derived values
  const hasNoTemplates = templates ? !templates.length : Boolean(error);
  // Stays that way until it closes, so templates that turn up late don't take the form away
  if (isOpen && !isBlank && (data || !canUse || hasNoTemplates)) setIsBlank(true);

  const handleClose = (): void => {
    setIsBlank(false);
    onClose();
  };

  return (
    <>
      <NewProjectWizard
        workspaceSlug={workspaceSlug}
        isOpen={isOpen && !isBlank}
        onClose={handleClose}
        setToFavorite={setToFavorite}
        templates={templates}
        onPickEmpty={() => setIsBlank(true)}
      />
      <BlankProjectModal {...props} isOpen={isOpen && isBlank} onClose={handleClose} />
    </>
  );
});
