/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import type { TExpenseFilters } from "@plane/types";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// hooks
import { BUDGET_KEY, useCanViewBudgets } from "@/hooks/use-budgets";
// services
import { ExpenseService } from "@/services/expense.service";

const expenseService = new ExpenseService();

/** The first `count` expenses this person may open. Shares its start with the budgets, so both follow a change. */
export const useExpenses = (workspaceSlug: string, filters: TExpenseFilters, count: number) => {
  const canView = useCanViewBudgets(workspaceSlug);
  const expenses = useSWR(
    canView ? `${BUDGET_KEY}_EXPENSES_${workspaceSlug}_${JSON.stringify(filters)}_${count}` : null,
    () => loadExpenses(workspaceSlug, filters, count),
    { revalidateOnFocus: true, keepPreviousData: true }
  );
  return { ...expenses, canView };
};

/** The one a link points to. */
export const useExpense = (workspaceSlug: string, expenseId: string | undefined, onError: (error: unknown) => void) => {
  const canView = useCanViewBudgets(workspaceSlug);
  const { data, isValidating } = useSWR(
    // On its own, or it would load again while the page is still open on one that was just deleted
    canView && expenseId ? `LINKED_EXPENSE_${expenseId}` : null,
    () => expenseService.expense(workspaceSlug, expenseId ?? ""),
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, onError }
  );
  // The form keeps what it starts with, so an older copy won't do
  return isValidating ? undefined : data;
};

/** `totals` are of the whole list, also when only a part of the rows was asked for. */
export const loadExpenses = async (workspaceSlug: string, filters: TExpenseFilters, count: number) => {
  let totals: Awaited<ReturnType<typeof expenseService.list>>["totals"];
  const rows = await loadRows(count, async (limit, offset) => {
    const page = await expenseService.list(workspaceSlug, { ...filters, limit, offset });
    totals ??= page.totals;
    return page;
  });
  return { ...rows, totals };
};
