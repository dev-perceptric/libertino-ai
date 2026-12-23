/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { MilestonesService } from "@/services/milestones.service";

export const milestonesService = new MilestonesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** The milestones of a project. Guests never load them. */
export const useMilestones = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const { allowPermissions } = useUserPermissions();
  const canView =
    Boolean(workspaceSlug && projectId) &&
    allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  return useSWR(canView ? `MILESTONES_${workspaceSlug}_${projectId}` : null, () =>
    milestonesService.list(workspaceSlug ?? "", projectId ?? "")
  );
};
