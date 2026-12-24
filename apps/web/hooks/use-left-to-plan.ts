/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TBookingLines, TBookingLinesParams, TNotPlannedList } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
import { LEFT_KEY } from "@/hooks/use-planning";
// services
import { LeftToPlanService } from "@/services/left-to-plan.service";

const leftToPlanService = new LeftToPlanService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
const PAGE_SIZE = 50;

/** Hours that were sold come from budgets, so both have to be on. */
export const useCanSeeLeftToPlan = (workspaceSlug: string): boolean => {
  const { allowPermissions } = useUserPermissions();
  const isPlanningOn = useIsModuleOn(workspaceSlug, "planning");
  const isBudgetsOn = useIsModuleOn(workspaceSlug, "budgets");
  return isPlanningOn && isBudgetsOn && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
};

/** Sold hours that no person has yet, the soonest end first. */
export const useLeftToPlan = (workspaceSlug: string, filters: { client?: string; project?: string }, pages: number) => {
  const canView = useCanSeeLeftToPlan(workspaceSlug);
  const { client, project } = filters;
  const list = useSWR<TNotPlannedList>(
    canView ? [LEFT_KEY, "LIST", workspaceSlug, today(), client ?? "", project ?? "", pages].join("_") : null,
    async () => {
      const parts = await Promise.all(
        Array.from({ length: pages }, (_, index) =>
          leftToPlanService.notPlanned(workspaceSlug, {
            today: today(),
            client,
            project,
            limit: PAGE_SIZE,
            offset: index * PAGE_SIZE,
          })
        )
      );
      const [first] = parts;
      return {
        total: first?.total ?? 0,
        total_minutes: first?.total_minutes ?? 0,
        has_sold: first?.has_sold ?? true,
        results: parts.flatMap(({ results }) => results),
      };
    },
    { keepPreviousData: true }
  );
  return { ...list, canView };
};

/** The lines a booking can take hours of. Nothing is asked for before there's a project. */
export const useLineRooms = (workspaceSlug: string, params: TBookingLinesParams | null) => {
  const canView = useCanSeeLeftToPlan(workspaceSlug);
  return useSWR<TBookingLines>(
    canView && params ? `${LEFT_KEY}_LINES_${workspaceSlug}_${today()}_${JSON.stringify(params)}` : null,
    () => leftToPlanService.lines(workspaceSlug, { today: today(), ...(params as TBookingLinesParams) }),
    // The numbers of other days stay until the new ones are there. It's extra, so an error leaves the field out
    { keepPreviousData: true, shouldRetryOnError: false, revalidateOnFocus: false }
  );
};

// The most projects the server takes at once
const MOST_PROJECTS = 200;

/** What's worked, booked and left of the hours that were sold, by project. */
export const useProjectBars = (workspaceSlug: string, projectIds: string[]) => {
  const canView = useCanSeeLeftToPlan(workspaceSlug);
  const ids = sortBy(projectIds).join(",");
  return useSWR(
    canView && ids ? `${LEFT_KEY}_PROJECTS_${workspaceSlug}_${today()}_${ids}` : null,
    async () => {
      const all = ids.split(",");
      const groups = Array.from({ length: Math.ceil(all.length / MOST_PROJECTS) }, (_, index) =>
        all.slice(index * MOST_PROJECTS, (index + 1) * MOST_PROJECTS)
      );
      const parts = await Promise.all(
        groups.map((group) => leftToPlanService.projects(workspaceSlug, { today: today(), ids: group.join(",") }))
      );
      return Object.assign({}, ...parts) as (typeof parts)[number];
    },
    { keepPreviousData: true, shouldRetryOnError: false }
  );
};
