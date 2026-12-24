/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { FIGURE_BY_ASSET, HairlineFigure } from "@plane/blocks/empty-state";
// hooks
import { useCommandPalette } from "@/hooks/store/use-command-palette";

function ProjectSettingsPage() {
  // store hooks
  const { toggleCreateProjectModal } = useCommandPalette();
  return (
    <div className="mx-auto flex h-full max-w-[480px] flex-col items-center justify-center gap-4">
      <HairlineFigure name={FIGURE_BY_ASSET.project} className="w-48" />
      <div className="text-body-md-semibold text-tertiary">No projects yet</div>
      <div className="text-center text-body-xs-regular text-tertiary">
        Projects act as the foundation for goal-driven work. They let you manage your teams, tasks, and everything you
        need to get things done.
      </div>
      <div className="flex gap-2">
        <Button
          variant="primary"
          size="sm"
          stretch="auto"
          label="Start your first project"
          onClick={() => toggleCreateProjectModal(true)}
        />
      </div>
    </div>
  );
}

export default observer(ProjectSettingsPage);
