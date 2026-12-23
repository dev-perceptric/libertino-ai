/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// services
import { WorkingHoursService } from "@/services/working-hours.service";

const workingHoursService = new WorkingHoursService();

// Hours and holidays share this start, because each shows a part of the other
const HOURS_KEY = "WORKING_HOURS";

/** Everyone's normal week for admins, and only their own for members. */
export const useWorkingHours = (workspaceSlug: string, canView: boolean) =>
  useSWR(canView ? `${HOURS_KEY}_${workspaceSlug}` : null, () => workingHoursService.list(workspaceSlug));

/** The calendars with public holidays of this year and the next. */
export const useHolidayCalendars = (workspaceSlug: string, canView: boolean) =>
  useSWR(canView ? `${HOURS_KEY}_CALENDARS_${workspaceSlug}` : null, () =>
    workingHoursService.calendars(workspaceSlug)
  );

/** The countries whose holidays the app knows, and the regions of the picked one. */
export const useHolidayCountries = (workspaceSlug: string, country: string | undefined) =>
  useSWR(
    `HOLIDAY_COUNTRIES_${workspaceSlug}_${country ?? ""}`,
    () => workingHoursService.countries(workspaceSlug, country),
    { keepPreviousData: true, revalidateIfStale: false, revalidateOnFocus: false }
  );

/** Reload hours and calendars after either changed. */
export const useReloadHours = () => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(HOURS_KEY)), [mutate]);
};
