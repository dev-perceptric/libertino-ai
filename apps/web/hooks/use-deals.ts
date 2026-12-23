/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import type { TDealDetail, TDealFilters, TDealSort } from "@plane/types";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// hooks
import { useIsModuleOn } from "@/hooks/use-modules";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";

const dealService = new DealService();

const DEALS_KEY = "DEALS";
/** What can look different after a deal changed: a won one also changes its client and the budgets. */
const FOLLOWS_DEALS = [DEALS_KEY, "TIMELINE", "CLIENTS", "CONTACTS", "TIME_TRACKING"];

/** The status of a deal that's gone, or that this person can't open. */
const NOT_FOUND = 404;

/** Sales is on and this person sees amounts, so they can make deals. Use it in an observer. */
export const useCanSeeDeals = (workspaceSlug: string): boolean => {
  const isSalesOn = useIsModuleOn(workspaceSlug, "sales");
  const { seesSome } = useMoneyAccess(workspaceSlug);
  return isSalesOn && seesSome;
};

/** Reload everything that shows deals, except for one key that's right already. */
export const useReloadDeals = () => {
  const { mutate } = useSWRConfig();
  return useCallback(
    (except?: string) =>
      mutate(
        (key) =>
          typeof key === "string" && key !== except && FOLLOWS_DEALS.some((start) => key.startsWith(`${start}_`))
      ),
    [mutate]
  );
};

/** The first `count` deals that match. */
export const useDeals = (
  workspaceSlug: string,
  filters: TDealFilters,
  sort: TDealSort | undefined,
  count: number,
  isNeeded = true
) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  const key = `${DEALS_KEY}_LIST_${workspaceSlug}_${JSON.stringify(filters)}_${sort ?? ""}_${count}`;
  return useSWR(
    canSee && isNeeded ? key : null,
    () =>
      loadRows(count, (limit, offset) => dealService.deals(workspaceSlug, { ...filters, sort, limit, offset })),
    { keepPreviousData: true }
  );
};

/** The open deals, a column for each stage. */
export const useDealBoard = (workspaceSlug: string, filters: TDealFilters, isNeeded = true) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  return useSWR(
    canSee && isNeeded ? `${DEALS_KEY}_BOARD_${workspaceSlug}_${JSON.stringify(filters)}` : null,
    () => dealService.board(workspaceSlug, filters),
    { keepPreviousData: true }
  );
};

const getDealKey = (dealId: string): string => `${DEALS_KEY}_ONE_${dealId}`;

/** One deal. `show` puts the answer of a change on the page. */
export const useDeal = (workspaceSlug: string, dealId: string) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  const reload = useReloadDeals();
  const key = getDealKey(dealId);
  const deal = useSWR<TDealDetail, TAnswerError>(
    canSee ? key : null,
    () => dealService.deal(workspaceSlug, dealId),
    { shouldRetryOnError: (error) => error.status !== NOT_FOUND }
  );
  const { mutate } = deal;

  const show = useCallback(
    (data: TDealDetail): void => {
      void mutate(data, { revalidate: false });
      void reload(key);
    },
    [mutate, reload, key]
  );

  return { ...deal, canSee, show, isMissing: deal.error?.status === NOT_FOUND };
};

export const useDealStages = (workspaceSlug: string) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  return useSWR(canSee ? `${DEALS_KEY}_STAGES_${workspaceSlug}` : null, () => dealService.stages(workspaceSlug));
};

export const useLostReasons = (workspaceSlug: string) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  return useSWR(canSee ? `${DEALS_KEY}_REASONS_${workspaceSlug}` : null, () => dealService.reasons(workspaceSlug));
};

/** The reader's own views and the shared ones. */
export const useDealViews = (workspaceSlug: string) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  return useSWR(canSee ? `${DEALS_KEY}_VIEWS_${workspaceSlug}` : null, () => dealService.views(workspaceSlug));
};

/** Next steps that wait for whoever is signed in, with what's late first. */
export const useMySteps = (workspaceSlug: string, limit: number, isNeeded = true) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  return useSWR(
    canSee && isNeeded ? `${DEALS_KEY}_STEPS_${workspaceSlug}_${limit}` : null,
    () => dealService.mySteps(workspaceSlug, { limit }),
    { keepPreviousData: true }
  );
};
