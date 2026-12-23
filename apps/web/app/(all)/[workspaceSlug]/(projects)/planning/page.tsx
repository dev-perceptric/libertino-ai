/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ModuleGate } from "@/components/module-switches/module-gate";
import { PlanningPage } from "@/components/planning/planning-page";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import type { Route } from "./+types/page";

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

function WorkspacePlanningPage({ params }: Route.ComponentProps) {
  const { workspaceSlug } = params;
  // store hooks
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();

  // Before the module: guests can't know whether it's on
  if (workspaceUserInfo[workspaceSlug] && !allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug))
    return <NotAuthorizedView section="general" />;
  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="planning">
      <PlanningPage workspaceSlug={workspaceSlug} />
    </ModuleGate>
  );
}

export default observer(WorkspacePlanningPage);
