/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TDashboard, TReportCompare, TReportPage, TReportPeriodKey } from "@plane/types";

/** What a whole dashboard can be limited to. */
export const FILTERS = ["client", "project", "person"] as const;
export type TDashboardFilter = (typeof FILTERS)[number];

export const COMPARES: TReportCompare[] = ["previous", "last_year"];

// Each chart has its own dates
const OWN = "own";
// No client, or nobody
const NOBODY = "none";
const PARAMS = ["period", "start", "end", "compare", ...FILTERS];

/** Without empty lists, and only compared when there's a period to compare. */
export const tidyChoices = ({ period, compare, ...filters }: TReportPage): TReportPage => ({
  ...(period ? { period } : {}),
  ...(period && compare ? { compare } : {}),
  ...Object.fromEntries(FILTERS.filter((field) => filters[field]?.length).map((field) => [field, filters[field]])),
});

export const countChoices = (choices: TReportPage) => Object.keys(tidyChoices(choices)).length;

export const getSavedChoices = ({ period, filters }: Pick<TDashboard, "period" | "filters">): TReportPage => {
  const { key, start, end, compare } = period;
  return tidyChoices({ ...(key ? { period: { key, start, end } } : {}), compare, ...filters });
};

/** The other way around, for the server. */
export const toDashboard = (choices: TReportPage): Pick<TDashboard, "period" | "filters"> => {
  const { period, compare, ...filters } = tidyChoices(choices);
  return { period: period ? { ...period, ...(compare ? { compare } : {}) } : {}, filters };
};

/** What someone is looking at, as it's in the address. Undefined: the dashboard as it was saved. */
export const readChoices = (params: URLSearchParams): TReportPage | undefined => {
  if (!PARAMS.some((name) => params.has(name))) return undefined;
  const key = params.get("period") ?? OWN;
  const compare = params.get("compare") as TReportCompare | null;
  return tidyChoices({
    ...(key === OWN
      ? {}
      : {
          period: {
            key: key as TReportPeriodKey,
            start: params.get("start") ?? undefined,
            end: params.get("end") ?? undefined,
          },
        }),
    compare: compare ?? undefined,
    ...Object.fromEntries(
      FILTERS.map((field) => [field, params.getAll(field).map((id) => (id === NOBODY ? null : id))])
    ),
  });
};

/** The choices as they go in an address, for a link and for the server. */
export const writeChoices = (choices: TReportPage): [string, string][] => {
  const { period, compare, ...filters } = tidyChoices(choices);
  return [
    ...(period ? ([["period", period.key]] as [string, string][]) : []),
    ...(period?.start && period.end
      ? ([
          ["start", period.start],
          ["end", period.end],
        ] as [string, string][])
      : []),
    ...(compare ? ([["compare", compare]] as [string, string][]) : []),
    ...FILTERS.flatMap((field) => (filters[field] ?? []).map((id): [string, string] => [field, id ?? NOBODY])),
  ];
};

/** A link says "own" when there's no period, so it also undoes what the dashboard was saved with. */
export const getChoicesQuery = (choices: TReportPage) =>
  new URLSearchParams([...(choices.period ? [] : [["period", OWN]]), ...writeChoices(choices)]).toString();

export const isSameChoices = (one: TReportPage, other: TReportPage) => getChoicesQuery(one) === getChoicesQuery(other);
