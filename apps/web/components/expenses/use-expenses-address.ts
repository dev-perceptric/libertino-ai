/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
// plane imports
import type { TExpenseFilters } from "@plane/types";
import { EXPENSE_STATES } from "@plane/types";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";

const FILTERS = ["budget", "client", "person"] as const;

/**
 * The filters of the page live in the address, so a link shows the same list. `ask=1` opens the form,
 * and `expense` with an id opens that one. */
export const useExpensesAddress = (workspaceSlug: string) => {
  const params = useSearchParams();
  const router = useAppRouter();

  const filters = useMemo<TExpenseFilters>(() => {
    const state = EXPENSE_STATES.find((value) => value === params.get("state"));
    const others = FILTERS.flatMap((name) => {
      const value = params.get(name);
      return value ? [[name, value]] : [];
    });
    return { ...Object.fromEntries(others), ...(state && { state }) };
  }, [params]);

  const show = useCallback(
    (next: TExpenseFilters, isAsking = false) => {
      const query = new URLSearchParams(
        Object.entries({ ...next, ask: isAsking ? "1" : undefined }).filter(
          (pair): pair is [string, string] => typeof pair[1] === "string"
        )
      );
      router.replace(`/${workspaceSlug}/expenses/${query.size ? `?${query.toString()}` : ""}`);
    },
    [router, workspaceSlug]
  );

  return { filters, show, isAsking: params.get("ask") === "1", expenseId: params.get("expense") ?? undefined };
};
