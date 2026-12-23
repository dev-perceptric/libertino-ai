/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { ModuleGate } from "@/components/module-switches/module-gate";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { MyPlan } from "@/components/planning/my-plan";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { Route } from "./+types/page";

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

function ProfilePlanPage({ params }: Route.ComponentProps) {
  const { workspaceSlug, userId } = params;
  const { data: reader } = useUser();
  const { allowPermissions } = useUserPermissions();

  if (!reader) return null;
  // Everyone's plan is their own. The board shows what others work on
  if (reader.id !== userId || !allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug))
    return <NotAuthorizedView section="general" />;
  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="planning">
      <MyPlan workspaceSlug={workspaceSlug} />
    </ModuleGate>
  );
}

export default observer(ProfilePlanPage);
