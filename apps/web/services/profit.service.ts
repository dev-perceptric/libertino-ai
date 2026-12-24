/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TBudgetProfit, TPersonCostPayload, TPersonCosts } from "@plane/types";
// services
import { APIService } from "@/services/api.service";
import type { TBudgetReader } from "@/services/budget.service";
import { readAnswer } from "@/services/read-answer";

const NO_ACCESS = 403;

/** What an hour of each person costs, and what that leaves of a budget. */
export class ProfitService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private url(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/person-costs/${path}`;
  }

  /** `period` is a month of a retainer, or `all` of them. */
  profit(workspaceSlug: string, budgetId: string, params: TBudgetReader): Promise<TBudgetProfit> {
    return readAnswer(this.get(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/profit/`, { params }));
  }

  /** Nothing for someone who may not see any cost, not even their own. */
  async costs(workspaceSlug: string): Promise<TPersonCosts | null> {
    try {
      return await readAnswer<TPersonCosts>(this.get(this.url(workspaceSlug)));
    } catch (error) {
      if ((error as { status?: number }).status === NO_ACCESS) return null;
      throw error;
    }
  }

  addCost(workspaceSlug: string, data: TPersonCostPayload & { user_id: string }): Promise<TPersonCosts> {
    return readAnswer(this.post(this.url(workspaceSlug), data));
  }

  updateCost(workspaceSlug: string, costId: string, data: TPersonCostPayload): Promise<TPersonCosts> {
    return readAnswer(this.patch(this.url(workspaceSlug, `${costId}/`), data));
  }

  removeCost(workspaceSlug: string, costId: string): Promise<TPersonCosts> {
    return readAnswer(this.delete(this.url(workspaceSlug, `${costId}/`)));
  }

  letPeopleSeeOwn(workspaceSlug: string, people_see_own: boolean): Promise<TPersonCosts> {
    return readAnswer(this.patch(this.url(workspaceSlug, "settings/"), { people_see_own }));
  }
}
