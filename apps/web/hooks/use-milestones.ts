/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
// services
import { MilestonesService } from "@/services/milestones.service";

export const milestonesService = new MilestonesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** The milestones of a project, for components that observe the stores. Guests never load them. */
export const useMilestones = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const { allowPermissions } = useUserPermissions();
  const { getProjectById } = useProject();
  const canView =
    Boolean(workspaceSlug && projectId) &&
    allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  const milestones = useSWR(canView ? `MILESTONES_${workspaceSlug}_${projectId}` : null, () =>
    milestonesService.list(workspaceSlug ?? "", projectId ?? "")
  );
  const canEdit = Boolean(milestones.data?.can_edit) && !getProjectById(projectId)?.archived_at;
  return { ...milestones, canView, canEdit };
};
