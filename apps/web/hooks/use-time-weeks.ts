/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";

const timeWeeksService = new TimeWeeksService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
// Shares its start with the time lists, so saving time anywhere refreshes all of these
const WEEKS_KEY = "TIME_TRACKING_WEEKS";

/** Members and admins, while Time is on. Guests and clients never load any of it. */
const useCanTrack = (workspaceSlug: string, roles = TEAM) => {
  const { allowPermissions } = useUserPermissions();
  const isTimeOn = useIsModuleOn(workspaceSlug, "time");
  return isTimeOn && allowPermissions(roles, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
};

/** The lines time without a work item can go on. Nothing loads without a project. */
export const useProjectLines = (workspaceSlug: string, projectId: string, date: string, userId?: string) => {
  const canTrack = useCanTrack(workspaceSlug);
  return useSWR(
    canTrack && projectId ? `${WEEKS_KEY}_LINES_${projectId}_${date}_${userId ?? ""}` : null,
    () => timeWeeksService.projectLines(workspaceSlug, projectId, { date, user_id: userId }),
    { keepPreviousData: true, shouldRetryOnError: false }
  );
};

/** The reader's stopped timers that still need a project. */
export const useUnfinishedTime = (workspaceSlug: string) => {
  const canTrack = useCanTrack(workspaceSlug);
  return useSWR(canTrack ? `${WEEKS_KEY}_UNFINISHED_${workspaceSlug}` : null, () =>
    timeWeeksService.unfinished(workspaceSlug)
  );
};

/** What was changed at once, the newest first. */
export const useTimeChanges = (workspaceSlug: string, count: number, isShown: boolean) =>
  useSWR(
    isShown ? `${WEEKS_KEY}_CHANGES_${workspaceSlug}_${count}` : null,
    () => loadRows(count, (limit, offset) => timeWeeksService.changes(workspaceSlug, limit, offset)),
    { keepPreviousData: true }
  );

export const useTimeChange = (workspaceSlug: string, changeId: string | undefined) =>
  useSWR(changeId ? `${WEEKS_KEY}_CHANGE_${changeId}` : null, () =>
    timeWeeksService.change(workspaceSlug, changeId ?? "")
  );

/** The week with this day in it. Left out: this week, and the reader's own. */
export const useTimeWeek = (workspaceSlug: string, day?: string, userId?: string) => {
  const canTrack = useCanTrack(workspaceSlug);
  return useSWR(
    canTrack ? `${WEEKS_KEY}_WEEK_${workspaceSlug}_${day ?? ""}_${userId ?? ""}` : null,
    () => timeWeeksService.week(workspaceSlug, { day, user_id: userId }),
    { revalidateOnFocus: true, keepPreviousData: true, shouldRetryOnError: false }
  );
};

/** Whose weeks the reader can open: everyone's for an admin, and those of people they manage. */
export const useWeekPeople = (workspaceSlug: string) => {
  const canTrack = useCanTrack(workspaceSlug);
  const { data } = useSWR(canTrack ? `${WEEKS_KEY}_PEOPLE_${workspaceSlug}` : null, () =>
    timeWeeksService.weekPeople(workspaceSlug)
  );
  return data?.results ?? [];
};

/** A week for whoever approves it. */
export const useWeekReview = (workspaceSlug: string, weekId: string) => {
  const canTrack = useCanTrack(workspaceSlug);
  return useSWR(
    canTrack ? `${WEEKS_KEY}_REVIEW_${weekId}` : null,
    () => timeWeeksService.review(workspaceSlug, weekId),
    // What someone is about to approve stays as they see it. The server says so when it changed
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false }
  );
};

/** When weeks start and who hears about missing hours. Only admins load it. */
export const useTimeSettings = (workspaceSlug: string) => {
  const canTrack = useCanTrack(workspaceSlug, [EUserPermissions.ADMIN]);
  return useSWR(canTrack ? `${WEEKS_KEY}_SETTINGS_${workspaceSlug}` : null, () =>
    timeWeeksService.settings(workspaceSlug)
  );
};
