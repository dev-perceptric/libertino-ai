/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { EIssuesStoreType } from "@plane/types";
// hooks
import { useIssues } from "@/hooks/store/use-issues";
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { PlannedHoursService } from "@/services/planned-hours.service";

const plannedHoursService = new PlannedHoursService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** Whether this person sees planned hours in a project, or anywhere without one. Guests and clients never do. */
export const useCanSeeHours = (workspaceSlug: string, projectId?: string): boolean => {
  const { allowPermissions } = useUserPermissions();
  const isBudgetsOn = useIsModuleOn(workspaceSlug, "budgets");
  const level = projectId ? EUserPermissionsLevel.PROJECT : EUserPermissionsLevel.WORKSPACE;
  return isBudgetsOn && allowPermissions(TEAM, level, workspaceSlug, projectId);
};

/** Planned and worked hours of a work item. Shares its start with the time lists, so it follows a timer that stops. */
export const useWorkItemHours = (workspaceSlug: string, projectId: string, issueId: string) => {
  const canView = useCanSeeHours(workspaceSlug, projectId) && Boolean(projectId && issueId);
  const hours = useSWR(canView ? `TIME_TRACKING_HOURS_${issueId}` : null, () =>
    plannedHoursService.hours(workspaceSlug, projectId, issueId)
  );
  return { ...hours, canView };
};

/** Keeps the hours in a list up to date with time that's saved or planned elsewhere. */
export const useListHours = (storeType: EIssuesStoreType): void => {
  const {
    issues: { hours },
  } = useIssues(storeType);
  useSWR(
    hours.isLoaded ? `TIME_TRACKING_LIST_HOURS_${storeType}` : null,
    async () => {
      await hours.loadAgain();
      return null;
    },
    { revalidateOnMount: false, revalidateOnFocus: false, revalidateOnReconnect: false }
  );
};
