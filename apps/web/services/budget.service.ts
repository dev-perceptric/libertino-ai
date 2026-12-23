/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TAppliesFrom,
  TBudget,
  TBudgetDetail,
  TBudgetLinePayload,
  TBudgetPayload,
  TBudgetSection,
  TBudgetTime,
  TEvery,
  TFinishCheck,
  TFinishedBudgets,
  TFinishPayload,
  TFirstMonth,
  TKindOfWork,
  TKindsOfWork,
  TLineSuggestion,
  TMoveEntriesPayload,
  TMovePreview,
  TNewBudgetPayload,
  TRateCard,
  TRateLine,
  TWorkItemLine,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** The reader's own day and the first day of their week, where Sunday is 0. `period` is the month of a retainer they
 * look at. Left out: the one with today in it. */
export type TBudgetReader = { today: string; week_start: number; period?: string };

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
      const { response } = error as { response?: { data?: object; status: number } };
      // Without a connection there's no answer, and an empty error looks as if it's still loading
      throw { ...response?.data, status: response?.status };
    }
  }

  /** `with_profit` adds cost and profit, for people who see all money. */
  budgets(
    workspaceSlug: string,
    params: TBudgetReader & { with_profit?: true }
  ): Promise<{ can_create: boolean; budgets: TBudget[] }> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/`, { params }));
  }

  createBudget(workspaceSlug: string, data: TNewBudgetPayload, params: TBudgetReader): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/`, data, { params }));
  }

  /** What a first month that starts halfway comes to. */
  firstMonth(
    workspaceSlug: string,
    params: { every: TEvery; starts_on: string; quantity: string; unit: "hour"; price: string; currency: string }
  ): Promise<TFirstMonth> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/first-month/`, { params }));
  }

  budget(workspaceSlug: string, budgetId: string, params: TBudgetReader): Promise<TBudgetDetail> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/`, { params }));
  }

  /** Throws a `TRepricingConflict` when another client pays something else for hours that were worked already. */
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

  /** What's still open. Nothing changes. */
  finishCheck(
    workspaceSlug: string,
    budgetId: string,
    params: TBudgetReader & { on?: string }
  ): Promise<TFinishCheck> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/finish/`, { params }));
  }

  finishBudget(
    workspaceSlug: string,
    budgetId: string,
    data: TFinishPayload,
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/finish/`, data, { params }));
  }

  /** Each goes on its own, so one that can't doesn't hold up the others. */
  finishBudgets(workspaceSlug: string, ids: string[]): Promise<TFinishedBudgets> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/finish/`, { ids }));
  }

  /** What would move along with a line. Nothing changes. */
  moveLinePreview(workspaceSlug: string, budgetId: string, lineId: string, budget_id: string): Promise<TMovePreview> {
    const url = `/api/workspaces/${workspaceSlug}/budgets/${budgetId}/lines/${lineId}/move/`;
    return this.read(this.post(url, { budget_id, preview: true }));
  }

  /** Answers with the budget the line is on now. */
  moveLine(
    workspaceSlug: string,
    budgetId: string,
    lineId: string,
    budget_id: string,
    params: TBudgetReader
  ): Promise<{ budget: TBudgetDetail }> {
    const url = `/api/workspaces/${workspaceSlug}/budgets/${budgetId}/lines/${lineId}/move/`;
    return this.read(this.post(url, { budget_id }, { params }));
  }

  /** Moves time and expenses to another line, of this budget or another one. Answers with the budget they're on now. */
  moveEntries(
    workspaceSlug: string,
    budgetId: string,
    data: TMoveEntriesPayload,
    params: TBudgetReader
  ): Promise<{ budget: TBudgetDetail }> {
    return this.read(
      this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/move-entries/`, data, { params })
    );
  }

  /** Opens the next month of a retainer now, to plan it. */
  openNextPeriod(workspaceSlug: string, budgetId: string, params: TBudgetReader): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/periods/`, {}, { params }));
  }

  /** Sets the hours a line carries into a month by hand. */
  correctHours(
    workspaceSlug: string,
    budgetId: string,
    { periodId, lineId, ...data }: { periodId: string; lineId: string; minutes: number; note: string },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    const url = `/api/workspaces/${workspaceSlug}/budgets/${budgetId}/periods/${periodId}/lines/${lineId}/correction/`;
    return this.read(this.put(url, data, { params }));
  }

  /** Goes back to the hours that were worked out from the time. */
  removeCorrection(
    workspaceSlug: string,
    budgetId: string,
    { periodId, lineId }: { periodId: string; lineId: string },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    const url = `/api/workspaces/${workspaceSlug}/budgets/${budgetId}/periods/${periodId}/lines/${lineId}/correction/`;
    return this.read(this.delete(url, undefined, { params }));
  }

  /** Time on this budget, or time in its project that isn't on any. */
  time(
    workspaceSlug: string,
    budgetId: string,
    list: "time" | "unplaced",
    params: { limit: number; offset: number; today: string; period?: string }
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
    data: { lines: TBudgetLinePayload[]; applies_from?: TAppliesFrom },
    params: TBudgetReader
  ): Promise<TBudgetDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/budgets/${budgetId}/lines/`, data, { params }));
  }

  /** Throws a `TBudgetLineConflict` when someone has to look first. */
  updateLine(
    workspaceSlug: string,
    budgetId: string,
    lineId: string,
    data: Partial<TBudgetLinePayload> & { version: number; is_confirmed?: boolean; applies_from?: TAppliesFrom },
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

  /** Throws a `TRepricingConflict` when hours that were worked already get another price. */
  setHourlyRate(
    workspaceSlug: string,
    data: { client_id: string; hourly_rate: string | null; is_confirmed?: boolean }
  ): Promise<TRateCard[]> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/rate-cards/`, data));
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
