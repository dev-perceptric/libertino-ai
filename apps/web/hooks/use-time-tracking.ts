/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TTimeEntry, TTimer, TTimeReportParams } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";

const timeTrackingService = new TimeTrackingService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
// Everything that lists time shares this start, so saving time can refresh all of it
const TIME_KEY = "TIME_TRACKING";
// The most entries the server sends at once
const MAX_PAGE = 1000;

type TEntries = { total: number; entries: TTimeEntry[] };

/** The first `limit` entries of a list, in as many parts as the server needs. */
export const readEntries = async (
  limit: number,
  maxPage: number,
  read: (page: { limit: number; offset: number }) => Promise<TEntries>
): Promise<TEntries> => {
  // By id, because one that was added in the meantime moves the others along
  const entries = new Map<string, TTimeEntry>();
  let total = 0;
  for (let offset = 0; offset < limit; offset += maxPage) {
    // eslint-disable-next-line no-await-in-loop
    const page = await read({ limit: Math.min(maxPage, limit - offset), offset });
    total = page.total;
    for (const entry of page.entries) entries.set(entry.id, entry);
    if (offset + maxPage >= total) break;
  }
  return { total, entries: [...entries.values()] };
};

type TReceivedTimer = TTimer & { receivedAt: number };

const received = (timer: TTimer | null): TReceivedTimer | null => timer && { ...timer, receivedAt: Date.now() };

/** The signed-in person's timer. Guests don't have one, and nobody has while Time is turned off. */
export const useTimer = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const isTimeOn = useIsModuleOn(workspaceSlug, "time");
  const canTrack = isTimeOn && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data, mutate } = useSWR(
    canTrack ? `TIMER_${workspaceSlug}` : null,
    async () => received(await timeTrackingService.timer(workspaceSlug)),
    // It may have been stopped in another tab or on another computer
    { revalidateOnFocus: true }
  );
  const setTimer = useCallback((timer: TTimer | null) => mutate(received(timer), { revalidate: false }), [mutate]);
  return {
    canTrack,
    /** The server said whether there's a timer. */
    isLoaded: data !== undefined,
    timer: (canTrack && data) || null,
    setTimer,
    reloadTimer: () => mutate(),
  };
};

export const getTimerSeconds = (timer: TReceivedTimer) =>
  timer.seconds + (timer.is_running ? Math.max(0, Math.floor((Date.now() - timer.receivedAt) / 1000)) : 0);

/** The timer's seconds, counting along while it runs. */
export const useTimerSeconds = (timer: TReceivedTimer) => {
  const [seconds, setSeconds] = useState(() => getTimerSeconds(timer));

  useEffect(() => {
    const update = () => setSeconds(getTimerSeconds(timer));
    update();
    if (!timer.is_running) return;
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [timer]);

  return seconds;
};

/** The time on a work item. Guests never load it. Without an id there is nothing to load yet. */
export const useWorkItemTime = (workspaceSlug: string, projectId: string, issueId: string) => {
  const { allowPermissions } = useUserPermissions();
  const isTimeOn = useIsModuleOn(workspaceSlug, "time");
  const canView =
    isTimeOn &&
    Boolean(projectId && issueId) &&
    allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  return useSWR(canView ? `${TIME_KEY}_ITEM_${issueId}` : null, () =>
    timeTrackingService.workItemTime(workspaceSlug, projectId, issueId, today())
  );
};

export const useTimeReport = (workspaceSlug: string | undefined, params: TTimeReportParams) => {
  const isTimeOn = useIsModuleOn(workspaceSlug ?? "", "time");
  return useSWR(
    workspaceSlug && isTimeOn
      ? `${TIME_KEY}_REPORT_${workspaceSlug}_${params.start}_${params.end}_${params.today}`
      : null,
    () => timeTrackingService.report(workspaceSlug ?? "", params),
    { keepPreviousData: true }
  );
};

export const useTimeEntries = (
  workspaceSlug: string | undefined,
  params: TTimeReportParams & { client?: string; limit: number }
) => {
  const isTimeOn = useIsModuleOn(workspaceSlug ?? "", "time");
  return useSWR(
    workspaceSlug && isTimeOn
      ? `${TIME_KEY}_ENTRIES_${workspaceSlug}_${params.start}_${params.end}_${params.client ?? ""}_${params.today}_${params.limit}`
      : null,
    () =>
      readEntries(params.limit, MAX_PAGE, (page) =>
        timeTrackingService.entries(workspaceSlug ?? "", { ...params, ...page })
      ),
    { keepPreviousData: true }
  );
};

/** Reload every list and total after time was saved, changed or deleted. */
export const useReloadTime = () => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(TIME_KEY)), [mutate]);
};
