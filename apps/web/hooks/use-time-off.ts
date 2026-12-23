/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TTimeOffAway, TTimeOffFilters, TTimeOffPersonSums, TTimeOffPreviewParams } from "@plane/types";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { TimeOffService } from "@/services/time-off.service";

const timeOffService = new TimeOffService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
// Everything about time off shares this start, so one change can refresh all of it
const TIME_OFF_KEY = "TIME_OFF";
/** How long the form waits after the last change before it asks what the days take. */
const PREVIEW_WAIT = 300;
/** As many people as fit in one request. */
const TEAM_AT_ONCE = 200;

/** The start of the keys, or nothing for guests and while time off is turned off. */
const useTimeOffKey = (workspaceSlug: string | undefined) => {
  const { allowPermissions } = useUserPermissions();
  const isOn = useIsModuleOn(workspaceSlug ?? "", "time_off");
  const isTeam = allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  return workspaceSlug && isOn && isTeam ? `${TIME_OFF_KEY}_${workspaceSlug}` : null;
};

/** The kinds people can ask for. */
export const useTimeOffKinds = (workspaceSlug: string) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && `${key}_KINDS`, () => timeOffService.kinds(workspaceSlug));
};

/** Every kind with its rules. Only admins load it. */
export const useTimeOffKindSettings = (workspaceSlug: string, isAdmin: boolean) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && isAdmin ? `${key}_KIND_SETTINGS` : null, () => timeOffService.allKinds(workspaceSlug));
};

/** When the year starts, and whether an admin went through the first steps. Only admins load it. */
export const useTimeOffSettings = (workspaceSlug: string, isAdmin: boolean) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && isAdmin ? `${key}_SETTINGS` : null, () => timeOffService.settings(workspaceSlug));
};

/** The reader's own days of this year. */
export const useMySums = (workspaceSlug: string) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && `${key}_SUMS`, () => timeOffService.sums(workspaceSlug));
};

/** With the names that lists of people and of rows go by. */
const toTeamRow = ({ person, joined_on, sums }: TTimeOffPersonSums) => ({
  id: person.id,
  user_id: person.id,
  name: person.name,
  person,
  joined_on,
  sums,
});

/** Everyone's days of this year. Only admins load it. */
export const useTeamSums = (workspaceSlug: string, isAdmin: boolean) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && isAdmin ? `${key}_TEAM_SUMS` : null, async () => {
    const load = async (limit: number, offset: number) => {
      const { total, results } = await timeOffService.teamSums(workspaceSlug, limit, offset);
      return { total, results: results.map(toTeamRow) };
    };
    const first = await loadRows(TEAM_AT_ONCE, load);
    return first.total > TEAM_AT_ONCE ? loadRows(first.total, load) : first;
  });
};

/** Requests of the reader, or of the people they decide for. */
export const useTimeOffRequests = (workspaceSlug: string, filters: TTimeOffFilters, count: number) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(
    key && `${key}_REQUESTS_${JSON.stringify(filters)}_${count}`,
    () => loadRows(count, (limit, offset) => timeOffService.requests(workspaceSlug, filters, limit, offset)),
    { keepPreviousData: true }
  );
};

/** Whether the reader says yes or no for anyone. */
export const useIsTimeOffDecider = (workspaceSlug: string) => {
  const key = useTimeOffKey(workspaceSlug);
  const { data } = useSWR(key && `${key}_DECIDER`, async () => {
    const page = await timeOffService.requests(workspaceSlug, { scope: "team" }, 1, 0);
    return page.is_decider;
  });
  return Boolean(data);
};

export const useTimeOffRequest = (workspaceSlug: string, id: string | undefined) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(
    key && id ? `${key}_REQUEST_${id}` : null,
    () => timeOffService.getRequest(workspaceSlug, id ?? ""),
    // One that's gone or someone else's doesn't come back by asking again
    { shouldRetryOnError: false }
  );
};

/** What the days in the form would take. Waits until people stop changing them. */
export const useTimeOffPreview = (workspaceSlug: string, params: TTimeOffPreviewParams | undefined) => {
  const key = useTimeOffKey(workspaceSlug);
  const wanted = params ? JSON.stringify(params) : undefined;
  // states
  const [settled, setSettled] = useState(wanted);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), PREVIEW_WAIT);
    return () => clearTimeout(timer);
  }, [wanted]);

  const { data, error, isLoading } = useSWR(
    key && settled ? `${key}_PREVIEW_${settled}` : null,
    () => timeOffService.preview(workspaceSlug, JSON.parse(settled ?? "{}") as TTimeOffPreviewParams),
    { shouldRetryOnError: false, revalidateOnFocus: false }
  );
  const isWaiting = Boolean(wanted) && (settled !== wanted || isLoading);
  return { preview: isWaiting ? undefined : data, error: isWaiting ? undefined : error, isWaiting };
};

/** Who isn't there between two days. Without days: today and the 13 days after. */
export const useAway = (workspaceSlug: string | undefined, first?: string, last?: string) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && `${key}_AWAY_${first ?? ""}_${last ?? ""}`, () =>
    timeOffService.away(workspaceSlug ?? "", first, last)
  );
};

/** Whether someone in the answer of `away` is really gone on that day, and doesn't only wait for a yes. */
export const isAwayOn = (row: TTimeOffAway, day: string) =>
  row.away && row.state !== "waiting" && row.first_day <= day && (row.last_day === null || row.last_day >= day);

const NOBODY: ReadonlyMap<string, TTimeOffAway> = new Map();

/** Who is away right now, by user id. Empty for guests, who never ask for it. */
export const useAwayToday = (workspaceSlug: string | undefined): ReadonlyMap<string, TTimeOffAway> => {
  const { data } = useAway(workspaceSlug);
  return useMemo(
    () =>
      data
        ? new Map(data.people.filter((row) => isAwayOn(row, data.today)).map((row) => [row.person.id, row]))
        : NOBODY,
    [data]
  );
};

/** The reader's own open sick day. */
export const useSick = (workspaceSlug: string) => {
  const key = useTimeOffKey(workspaceSlug);
  return useSWR(key && `${key}_SICK`, () => timeOffService.sick(workspaceSlug));
};

/** Reload everything about time off after a change. */
export const useReloadTimeOff = () => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(TIME_OFF_KEY)), [mutate]);
};
