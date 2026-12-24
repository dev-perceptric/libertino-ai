/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// hooks
import { BUDGET_KEY, useBudgetReader } from "@/hooks/use-budgets";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import { ProfitService } from "@/services/profit.service";

const profitService = new ProfitService();

/** What's left of a budget. Only people who see all money ask for it. Without `period` it's the current month of a
 * retainer, and `all` is every month together. Use it in an observer. */
export const useProfit = (workspaceSlug: string, budgetId: string, period?: string) => {
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const reader = useBudgetReader();
  return useSWR(
    seesAll ? `${BUDGET_KEY}_PROFIT_${budgetId}_${reader.today}_${period ?? ""}` : null,
    () => profitService.profit(workspaceSlug, budgetId, { ...reader, period }),
    { revalidateOnFocus: true, keepPreviousData: true }
  );
};
