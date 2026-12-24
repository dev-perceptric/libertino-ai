/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import type { TPersonCosts } from "@plane/types";
// hooks
import { BUDGET_KEY, useCanViewBudgets } from "@/hooks/use-budgets";
// services
import { ProfitService } from "@/services/profit.service";

const profitService = new ProfitService();

/** What an hour of each person costs. Null for someone who may not see any. `show` puts the answer to a change on
 * screen, and the profit of every budget follows. */
export const usePersonCosts = (workspaceSlug: string, isWanted = true) => {
  const canView = useCanViewBudgets(workspaceSlug);
  const { mutate: mutateAll } = useSWRConfig();
  const costs = useSWR(canView && isWanted ? `PERSON_COSTS_${workspaceSlug}` : null, () =>
    profitService.costs(workspaceSlug)
  );
  const { mutate } = costs;
  const show = useCallback(
    (data: TPersonCosts) => {
      void mutate(data, { revalidate: false });
      void mutateAll((key) => typeof key === "string" && key.startsWith(BUDGET_KEY));
    },
    [mutate, mutateAll]
  );
  return { ...costs, show };
};
