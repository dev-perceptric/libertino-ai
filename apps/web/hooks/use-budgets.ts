/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TBudgetDetail } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions, useUserProfile } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
import { readEntries } from "@/hooks/use-time-tracking";
// services
import { BudgetService } from "@/services/budget.service";

const budgetService = new BudgetService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
// Shares its start with the time lists, so budgets follow when someone saves time
export const BUDGET_KEY = "TIME_TRACKING_BUDGETS";
const PRICES_KEY = "BUDGET_PRICES";
// The most entries the server sends at once
const MAX_PAGE = 200;

export const useCanViewBudgets = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const isBudgetsOn = useIsModuleOn(workspaceSlug, "budgets");
  return isBudgetsOn && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
};

/** The reader's own day and week, which the server counts with. */
export const useBudgetReader = () => {
  const { data: userProfile } = useUserProfile();
  const day = today();
  const weekStart = userProfile?.start_of_the_week ?? 0;
  return useMemo(() => ({ today: day, week_start: Number(weekStart) }), [day, weekStart]);
};

/** All budgets this person can open, the ones that need a look first. Guests never load them. `withProfit` is for people
 * who see all money. */
export const useBudgets = (workspaceSlug: string, withProfit = false) => {
  const canView = useCanViewBudgets(workspaceSlug);
  const reader = useBudgetReader();
  const budgets = useSWR(
    canView ? `${BUDGET_KEY}_LIST_${workspaceSlug}_${reader.today}${withProfit ? "_PROFIT" : ""}` : null,
    () => budgetService.budgets(workspaceSlug, withProfit ? { ...reader, with_profit: true } : reader),
    // The table stays while the profit is on its way
    { revalidateOnFocus: true, keepPreviousData: withProfit }
  );
  return { ...budgets, canView };
};

/** One budget. `show` puts the answer to a change on screen. `periodId` is a month of a retainer, and without it the
 * numbers are for the month with today in it. The old month stays until the next one is here. */
export const useBudget = (workspaceSlug: string, budgetId: string, periodId?: string) => {
  const canView = useCanViewBudgets(workspaceSlug);
  const ownReader = useBudgetReader();
  const reader = useMemo(() => (periodId ? { ...ownReader, period: periodId } : ownReader), [ownReader, periodId]);
  const { mutate: mutateAll } = useSWRConfig();
  const key = `${BUDGET_KEY}_ONE_${budgetId}_${reader.today}_${reader.week_start}_${periodId ?? ""}`;
  const budget = useSWR(canView ? key : null, () => budgetService.budget(workspaceSlug, budgetId, reader), {
    revalidateOnFocus: true,
    keepPreviousData: true,
  });
  const { mutate } = budget;

  const show = useCallback(
    (data: TBudgetDetail) => {
      void mutate(data, { revalidate: false });
      // Other pages show the same numbers
      void mutateAll((other) => typeof other === "string" && other.startsWith("TIME_TRACKING") && other !== key);
    },
    [mutate, mutateAll, key]
  );

  // What's kept can be of another budget
  const data = budget.data?.id === budgetId ? budget.data : undefined;
  return { ...budget, data, canView, reader, show };
};

/** The budget someone picks for an expense or a move, with its lines. Without an id nothing loads. */
export const usePickedBudget = (workspaceSlug: string, budgetId: string | null | undefined) => {
  const reader = useBudgetReader();
  return useSWR(budgetId ? `${BUDGET_KEY}_PICKED_${budgetId}_${reader.today}` : null, () =>
    budgetService.budget(workspaceSlug, budgetId ?? "", reader)
  );
};

export const useBudgetTime = (
  workspaceSlug: string,
  budgetId: string,
  list: "time" | "unplaced",
  limit: number,
  periodId?: string
) => {
  const { today: day } = useBudgetReader();
  return useSWR(
    `${BUDGET_KEY}_${list}_${budgetId}_${periodId ?? ""}_${limit}`,
    () =>
      readEntries(limit, MAX_PAGE, (page) =>
        budgetService.time(workspaceSlug, budgetId, list, { ...page, today: day, period: periodId })
      ),
    { keepPreviousData: true }
  );
};

/** Lines to start from, with the client's own prices first. Only for people who can change the budget. */
export const useLineSuggestions = (workspaceSlug: string, budgetId: string | undefined) =>
  useSWR(budgetId ? `${PRICES_KEY}_SUGGESTIONS_${budgetId}` : null, () =>
    budgetService.suggestions(workspaceSlug, budgetId ?? "")
  );

export const useKindsOfWork = (workspaceSlug: string | undefined) =>
  useSWR(workspaceSlug ? `${PRICES_KEY}_KINDS_${workspaceSlug}` : null, () =>
    budgetService.kindsOfWork(workspaceSlug ?? "")
  );

export const useRateCards = (workspaceSlug: string | undefined) =>
  useSWR(workspaceSlug ? `${PRICES_KEY}_CARDS_${workspaceSlug}` : null, () =>
    budgetService.rateCards(workspaceSlug ?? "")
  );

/** The line of a work item and the ones to choose from. Guests of the project never load it. */
export const useWorkItemLine = (workspaceSlug: string, projectId: string, issueId: string, date?: string) => {
  const { allowPermissions } = useUserPermissions();
  const isBudgetsOn = useIsModuleOn(workspaceSlug, "budgets");
  const canView =
    isBudgetsOn &&
    Boolean(projectId && issueId) &&
    allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  return useSWR(
    canView ? `TIME_TRACKING_LINE_${issueId}_${date ?? ""}` : null,
    () => budgetService.workItemLine(workspaceSlug, projectId, issueId, date),
    { keepPreviousData: true }
  );
};
