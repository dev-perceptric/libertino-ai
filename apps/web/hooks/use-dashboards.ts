/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TChartMeasure, TChartSplit, TReportDays, TReportPage } from "@plane/types";
// components
import { writeChoices } from "@/components/dashboards/choices";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions, useUserProfile } from "@/hooks/store/user";
// services
import { TeamDashboardService } from "@/services/team-dashboard.service";

const dashboardService = new TeamDashboardService();

const MONDAY = 1;

/** The dashboards of a workspace. Guests never load them. */
export const useDashboards = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const canView =
    isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const dashboards = useSWR(canView ? `DASHBOARDS_${workspaceSlug}` : null, () => dashboardService.list(workspaceSlug));
  return { ...dashboards, isAdmin, canView };
};

/** The numbers for a chart. Only admins load what time is worth. Null: nothing to load. */
export const useChartData = (
  workspaceSlug: string,
  measure: TChartMeasure,
  split: TChartSplit,
  choices: TReportPage | null
) => {
  const { allowPermissions } = useUserPermissions();
  const { data: userProfile } = useUserProfile();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const isHidden = measure === "worth" && !isAdmin;
  const day = today();
  const weekStart = userProfile?.start_of_the_week ?? MONDAY;
  const picked = writeChoices(choices ?? {});
  const chosen = picked.length > 0 ? `_${JSON.stringify(picked)}` : "";
  const chart = useSWR(
    // Shares its start with the time lists, so it follows when someone saves time
    isHidden || !choices
      ? null
      : `TIME_TRACKING_CHART_${workspaceSlug}_${measure}_${split}_${day}_${weekStart}${chosen}`,
    () => dashboardService.chart(workspaceSlug, { measure, split, today: day, week_start: weekStart }, picked),
    { revalidateOnFocus: true }
  );
  return { ...chart, isHidden };
};

/** The real dates of the period on top of a dashboard. The server works them out, along with a small number. */
export const useDashboardDays = (workspaceSlug: string, { period }: TReportPage): TReportDays | undefined => {
  const { data } = useChartData(workspaceSlug, "done", "", period ? { period } : null);
  if (!period) return undefined;
  return period.start && period.end ? { start: period.start, end: period.end } : data?.period;
};
