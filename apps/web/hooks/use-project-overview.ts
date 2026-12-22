/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { ProjectOverviewService } from "@/services/project/project-overview.service";

const projectOverviewService = new ProjectOverviewService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** Everything on a project's overview. Guests never load it. */
export const useProjectOverview = (workspaceSlug: string, projectId: string) => {
  const { allowPermissions } = useUserPermissions();
  const canView = allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  const day = today();
  const overview = useSWR(
    // Shares its start with the time lists, so it follows when someone saves time
    canView ? `TIME_TRACKING_OVERVIEW_${projectId}_${day}` : null,
    () => projectOverviewService.overview(workspaceSlug, projectId, day),
    { revalidateOnFocus: true }
  );
  return { ...overview, canView };
};
