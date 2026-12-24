/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
// plane imports
import type { TDealCloses, TDealFilters, TDealLayout, TDealSort, TDealSortField, TDealState } from "@plane/types";

export const DEAL_STATES: readonly (TDealState | "all")[] = ["open", "won", "lost", "all"];
export const DEAL_CLOSES: readonly TDealCloses[] = ["late", "this_month", "next_month", "this_quarter", "none"];
export const DEAL_SORTS: readonly TDealSortField[] = [
  "name",
  "client",
  "value",
  "chance",
  "owner",
  "next_step",
  "expected_close",
  "days",
];
const LAYOUTS: readonly TDealLayout[] = ["board", "list"];
const YES = "true";

/** What the page shows. All of it is in the address, so a link shows someone else the same. */
export type TDealsShown = {
  layout: TDealLayout;
  filters: TDealFilters;
  sort: TDealSort | undefined;
  /** The saved view it started from */
  viewId: string | undefined;
};

/** One of the known values, or nothing for something that was typed into the address. */
const readOneOf = <TValue extends string>(value: string | null, known: readonly TValue[]): TValue | undefined =>
  known.find((one) => one === value);

const readSort = (value: string | null): TDealSort | undefined => {
  const field = readOneOf(value?.replace("-", "") ?? null, DEAL_SORTS);
  if (!field) return undefined;
  return value?.startsWith("-") ? `-${field}` : field;
};

/** Without the empty ones, and always in the same order. */
export const cleanFilters = (filters: TDealFilters): TDealFilters => {
  const { state, stage, owner, client, closes, late_steps, search } = filters;
  return {
    ...(state && state !== "open" ? { state } : {}),
    ...(stage ? { stage } : {}),
    ...(owner ? { owner } : {}),
    ...(client ? { client } : {}),
    ...(closes ? { closes } : {}),
    ...(late_steps ? { late_steps } : {}),
    ...(search?.trim() ? { search: search.trim() } : {}),
  };
};

const readAddress = (params: URLSearchParams): TDealsShown => ({
  layout: readOneOf(params.get("layout"), LAYOUTS) ?? "board",
  filters: cleanFilters({
    state: readOneOf(params.get("state"), DEAL_STATES),
    stage: params.get("stage") ?? undefined,
    owner: params.get("owner") ?? undefined,
    client: params.get("client") ?? undefined,
    closes: readOneOf(params.get("closes"), DEAL_CLOSES),
    late_steps: params.get("late_steps") === YES ? true : undefined,
    search: params.get("search") ?? undefined,
  }),
  sort: readSort(params.get("sort")),
  viewId: params.get("view") ?? undefined,
});

const writeAddress = ({ layout, filters, sort, viewId }: TDealsShown): string => {
  const pairs = {
    ...(viewId ? { view: viewId } : {}),
    ...(layout === "list" ? { layout } : {}),
    ...cleanFilters(filters),
    ...(sort ? { sort } : {}),
  };
  return new URLSearchParams(Object.entries(pairs).map(([key, value]) => [key, String(value)])).toString();
};

type TDealsAddress = TDealsShown & { show: (change: Partial<TDealsShown>) => void };

export const useDealsAddress = (): TDealsAddress => {
  // router
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // derived values
  const address = params.toString();
  const shown = useMemo(() => readAddress(new URLSearchParams(address)), [address]);

  const show = useCallback(
    (change: Partial<TDealsShown>) => {
      const query = writeAddress({ ...shown, ...change });
      router.replace(query ? `${pathname}?${query}` : pathname);
    },
    [shown, router, pathname]
  );

  return { ...shown, show };
};
