/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
// plane imports
import type { TPlanLength, TPlanViewSettings } from "@plane/types";
import { getWeekStart } from "@plane/utils";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { SIX_MONTHS, SIX_WEEKS, TWO_WEEKS } from "./helper";

const LENGTHS: ReadonlyMap<string, TPlanLength> = new Map([
  ["2w", TWO_WEEKS],
  ["6w", SIX_WEEKS],
  ["6m", SIX_MONTHS],
]);
const NAMES_OF_LENGTHS = new Map([...LENGTHS].map(([name, days]) => [days, name]));

// A day as YYYY-MM-DD. Matches "2027-01-04"; rejects "2027-1-4" and "today".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&flags=gm&testString=2027-01-04%0A2027-1-4%0Atoday
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isDay = (value: string | null): value is string =>
  Boolean(value && DAY.test(value) && !Number.isNaN(Date.parse(value)));

const toIds = (value: string | null) => value?.split(",").filter(Boolean) ?? [];

export type TPlanViewState = TPlanViewSettings & {
  /** Always the first day of a week, as the reader counts them. */
  first: string;
};

/** How the reader looks at the plan. It's all in the address, so a link shows the same. */
export const usePlanViewState = () => {
  const router = useAppRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: userProfile } = useUserProfile();
  const startsOn = userProfile.start_of_the_week;
  const query = searchParams.toString();

  const view = useMemo((): TPlanViewState => {
    const params = new URLSearchParams(query);
    const from = params.get("from");
    return {
      by: params.get("by") === "project" ? "project" : "person",
      span: LENGTHS.get(params.get("span") ?? "") ?? TWO_WEEKS,
      sort: params.get("sort") === "free" ? "free" : "name",
      person_ids: toIds(params.get("person")),
      project_ids: toIds(params.get("project")),
      client_ids: toIds(params.get("client")),
      first: getWeekStart(isDay(from) ? from : today(), startsOn),
    };
  }, [query, startsOn]);

  const setView = useCallback(
    (changes: Partial<TPlanViewState>) => {
      const next = { ...view, ...changes };
      const params = new URLSearchParams();
      if (next.by !== "person") params.set("by", next.by);
      if (next.span !== TWO_WEEKS) params.set("span", NAMES_OF_LENGTHS.get(next.span) ?? "");
      if (next.sort !== "name") params.set("sort", next.sort);
      if (next.first !== getWeekStart(today(), startsOn)) params.set("from", next.first);
      const filters = { person: next.person_ids, project: next.project_ids, client: next.client_ids };
      for (const [name, ids] of Object.entries(filters)) if (ids.length) params.set(name, ids.join(","));
      // Commas can stay as they are, which keeps the address short
      const search = params.toString().replaceAll("%2C", ",");
      router.replace(search ? `${pathname}?${search}` : pathname);
    },
    [pathname, router, startsOn, view]
  );

  return { view, setView, startsOn };
};

export const NO_FILTERS = { person_ids: [], project_ids: [], client_ids: [] } satisfies Partial<TPlanViewSettings>;

export const countFilters = (view: TPlanViewSettings): number =>
  [view.person_ids, view.project_ids, view.client_ids].filter((ids) => ids.length).length;
