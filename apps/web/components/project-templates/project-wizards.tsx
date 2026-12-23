/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// local imports
import { CopyProjectWizard } from "./copy-project-wizard";
import { copyProjectWizard, saveTemplateWizard } from "./openers";
import { SaveTemplateWizard } from "./save-template-wizard";

/** The wizards that the menus of a project open. */
export function ProjectWizards(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const saving = saveTemplateWizard.useOpened();
  const copying = copyProjectWizard.useOpened();

  return (
    <>
      {saving.value && (
        <SaveTemplateWizard
          key={`save-${saving.run}`}
          workspaceSlug={workspaceSlug}
          projectId={saving.value.projectId}
          isOpen={saving.isOpen}
          onClose={saveTemplateWizard.close}
        />
      )}
      {copying.value && (
        <CopyProjectWizard
          key={`copy-${copying.run}`}
          workspaceSlug={workspaceSlug}
          projectId={copying.value.projectId}
          isOpen={copying.isOpen}
          onClose={copyProjectWizard.close}
        />
      )}
    </>
  );
}
