/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TChartMeasure, TChartSplit, TDashboardChart, TReportDays, TReportPage } from "@plane/types";
// components
import { writeChoices } from "@/components/dashboards/choices";
import { canSeeMeasure } from "@/components/dashboards/measures";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions, useUserProfile } from "@/hooks/store/user";
import type { TLoadRecords } from "@/hooks/use-answers";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import type { TChartRecordsQuery } from "@/services/team-dashboard.service";
import { TeamDashboardService } from "@/services/team-dashboard.service";

const dashboardService = new TeamDashboardService();

const MONDAY = 1;

/** The dashboards of a workspace. Guests never load them. */
export const useDashboards = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const canView = allowPermissions(
    [EUserPermissions.ADMIN, EUserPermissions.MEMBER],
    EUserPermissionsLevel.WORKSPACE,
    workspaceSlug
  );
  const dashboards = useSWR(canView ? `DASHBOARDS_${workspaceSlug}` : null, () => dashboardService.list(workspaceSlug));
  return { ...dashboards, canView };
};

/** The day it is for whoever looks, and how their week starts. */
const useChartReader = () => {
  const { data: userProfile } = useUserProfile();
  const weekStart = userProfile?.start_of_the_week ?? MONDAY;
  return useCallback(() => ({ today: today(), week_start: weekStart }), [weekStart]);
};

/** The numbers for a chart. Nobody asks for an amount they may not see. Null: nothing to load. */
export const useChartData = (
  workspaceSlug: string,
  measure: TChartMeasure,
  split: TChartSplit,
  choices: TReportPage | null
) => {
  const access = useMoneyAccess(workspaceSlug);
  const getReader = useChartReader();
  const isHidden = !canSeeMeasure(measure, access);
  const reader = getReader();
  const picked = writeChoices(choices ?? {});
  const chosen = picked.length > 0 ? `_${JSON.stringify(picked)}` : "";
  const chart = useSWR(
    // Shares its start with the time lists, so it follows when someone saves time
    isHidden || !choices
      ? null
      : `TIME_TRACKING_CHART_${workspaceSlug}_${measure as string}_${split}_${reader.today}_${reader.week_start}${chosen}`,
    () => dashboardService.chart(workspaceSlug, { measure, split, ...reader }, picked),
    { revalidateOnFocus: true }
  );
  return { ...chart, isHidden };
};

/** Gets what a bar or a number is made of. A key of null is the bar without a client. */
export const useChartRecords = (
  workspaceSlug: string,
  { measure, split }: Pick<TDashboardChart, "measure" | "split">,
  choices: TReportPage
) => {
  const getReader = useChartReader();
  return (part: Pick<TChartRecordsQuery, "key" | "part" | "currency">): TLoadRecords =>
    (page) =>
      dashboardService.records(workspaceSlug, { measure, split, ...part, ...getReader(), ...page }, choices);
};

/** The real dates of the period on top of a dashboard. The server works them out, along with a small number. */
export const useDashboardDays = (workspaceSlug: string, { period }: TReportPage): TReportDays | undefined => {
  const { data } = useChartData(workspaceSlug, "done", "", period ? { period } : null);
  if (!period) return undefined;
  return period.start && period.end ? { start: period.start, end: period.end } : data?.period;
};
