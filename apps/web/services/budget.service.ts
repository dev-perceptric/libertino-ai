/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TBudget,
  TBudgetDetail,
  TBudgetLinePayload,
  TBudgetPayload,
  TBudgetSection,
  TBudgetTime,
  TKindOfWork,
  TKindsOfWork,
  TLineSuggestion,
  TRateCard,
  TRateLine,
  TWorkItemLine,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** The reader's own day and the first day of their week, where Sunday is 0. */
export type TBudgetReader = { today: string; week_start: number };

type TResponse<T> = Promise<{ data: T }>;

/** Budgets, their lines, and the prices to start from. Changes answer with everything that changed along. */
export class BudgetService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private async read<T>(request: TResponse<T>): Promise<T> {
    try {
      return (await request).data;
    } catch (error) {
      throw (error as { response?: { data: unknown } }).response?.data;
    }
  }

  budgets(workspaceSlug: string, params: TBudgetReader): Promise<{ can_create: boolean; budgets: TBudget[] }> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/`, { params }));
  }

  createBudget(
    workspaceSlug: string,
    data: TBudgetPayload & { lines: TBudgetLinePayload[] },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/`, data, { params }));
  }

  budget(workspaceSlug: string, budgetId: string, params: TBudgetReader): Promise<TBudgetDetail> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/`, { params }));
  }

  updateBudget(
    workspaceSlug: string,
    budgetId: string,
    data: Partial<TBudgetPayload>,
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/`, data, { params }));
  }

  deleteBudget(workspaceSlug: string, budgetId: string): Promise<void> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/`));
  }

  /** Time on this budget, or time in its project that isn't on any. */
  time(
    workspaceSlug: string,
    budgetId: string,
    list: "time" | "unplaced",
    params: { limit: number; offset: number; today: string }
  ): Promise<TBudgetTime> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/${list}/`, { params }));
  }

  placeTime(
    workspaceSlug: string,
    budgetId: string,
    data: { service_id: string; entry_ids: string[] },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/unplaced/`, data, { params }));
  }

  suggestions(workspaceSlug: string, budgetId: string): Promise<TLineSuggestion[]> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/suggestions/`));
  }

  addLines(
    workspaceSlug: string,
    budgetId: string,
    lines: TBudgetLinePayload[],
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/lines/`, { lines }, { params }));
  }

  /** Throws a `TBudgetLineConflict` when someone has to look first. */
  updateLine(
    workspaceSlug: string,
    budgetId: string,
    lineId: string,
    data: Partial<TBudgetLinePayload> & { version: number; is_confirmed?: boolean },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(
      this.patch(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/lines/${lineId}/`, data, { params })
    );
  }

  deleteLine(workspaceSlug: string, budgetId: string, lineId: string, params: TBudgetReader): Promise<TBudgetDetail> {
    return this.read(
      this.delete(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/lines/${lineId}/`, undefined, { params })
    );
  }

  createSection(
    workspaceSlug: string,
    budgetId: string,
    data: Pick<TBudgetSection, "name">,
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/sections/`, data, { params }));
  }

  updateSection(
    workspaceSlug: string,
    budgetId: string,
    sectionId: string,
    data: Pick<TBudgetSection, "name">,
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(
      this.patch(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/sections/${sectionId}/`, data, { params })
    );
  }

  deleteSection(
    workspaceSlug: string,
    budgetId: string,
    sectionId: string,
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(
      this.delete(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/sections/${sectionId}/`, undefined, { params })
    );
  }

  saveOrder(
    workspaceSlug: string,
    budgetId: string,
    data: { sections: string[]; lines: { id: string; section_id: string | null }[] },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/order/`, data, { params }));
  }

  kindsOfWork(workspaceSlug: string): Promise<TKindsOfWork> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/kinds-of-work/`));
  }

  createKind(workspaceSlug: string, data: { name: string; price: string | null }): Promise<TKindsOfWork> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/kinds-of-work/`, data));
  }

  updateKind(
    workspaceSlug: string,
    kindId: string,
    data: Partial<Pick<TKindOfWork, "name" | "price" | "is_archived">>
  ): Promise<TKindsOfWork> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/kinds-of-work/${kindId}/`, data));
  }

  /** Everything of this kind moves to the other one. */
  mergeKind(workspaceSlug: string, kindId: string, into: string): Promise<TKindsOfWork> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/kinds-of-work/${kindId}/merge/`, { into }));
  }

  rateCards(workspaceSlug: string): Promise<TRateCard[]> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/rate-cards/`));
  }

  setHourlyRate(workspaceSlug: string, client_id: string, hourly_rate: string | null): Promise<TRateCard[]> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/rate-cards/`, { client_id, hourly_rate }));
  }

  createRateLine(
    workspaceSlug: string,
    data: Omit<TRateLine, "id"> & { client_id: string | null }
  ): Promise<TRateCard[]> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/rate-lines/`, data));
  }

  updateRateLine(workspaceSlug: string, lineId: string, data: Partial<Omit<TRateLine, "id">>): Promise<TRateCard[]> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/rate-lines/${lineId}/`, data));
  }

  deleteRateLine(workspaceSlug: string, lineId: string): Promise<TRateCard[]> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/rate-lines/${lineId}/`));
  }

  /** With a date, it also says which line new time on that day would land on. */
  workItemLine(workspaceSlug: string, projectId: string, issueId: string, date?: string): Promise<TWorkItemLine> {
    return this.read(
      this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/line/`, { params: { date } })
    );
  }

  setWorkItemLine(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    service_id: string | null
  ): Promise<TWorkItemLine> {
    return this.read(
      this.put(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/line/`, { service_id })
    );
  }
}
