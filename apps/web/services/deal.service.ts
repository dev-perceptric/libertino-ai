/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TDeal,
  TDealBoard,
  TDealDetail,
  TDealFilters,
  TDealKindPayload,
  TDealPayload,
  TDealQuery,
  TDealSort,
  TDealStagePayload,
  TDealStages,
  TDealStart,
  TDealStartAnswer,
  TDealStartChoices,
  TDealStepPayload,
  TDealView,
  TDealViewPayload,
  TLostReasons,
  TMyDealStep,
  TNewDealPayload,
} from "@plane/types";
// services
import { AnswersService } from "@/services/answers.service";

export type TDealPage = TDealQuery & { sort?: TDealSort; limit: number; offset: number };

/** Deals, their stages and what happens to them. Every change of a deal answers with the whole deal. */
export class DealService extends AnswersService {
  constructor() {
    super(API_BASE_URL);
  }

  /** `limit`: how many deals of each stage. */
  board(workspaceSlug: string, params: TDealFilters & { limit: number }): Promise<TDealBoard> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/deals/board/`, { params }));
  }

  deals(workspaceSlug: string, params: TDealPage): Promise<{ results: TDeal[]; total: number }> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/deals/`, { params }));
  }

  create(workspaceSlug: string, data: TNewDealPayload): Promise<TDealDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deals/`, data));
  }

  deal(workspaceSlug: string, dealId: string): Promise<TDealDetail> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/deals/${dealId}/`));
  }

  update(workspaceSlug: string, dealId: string, data: Partial<TDealPayload>): Promise<TDealDetail> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/deals/${dealId}/`, data));
  }

  remove(workspaceSlug: string, dealId: string): Promise<void> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/deals/${dealId}/`));
  }

  move(workspaceSlug: string, dealId: string, stage_id: string): Promise<TDealDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/move/`, { stage_id }));
  }

  setKind(workspaceSlug: string, dealId: string, data: TDealKindPayload): Promise<TDealDetail> {
    return this.read(this.put(`/api/workspaces/${workspaceSlug}/deals/${dealId}/kind/`, data));
  }

  /** The whole list of who's on it, next to the owner. */
  setPeople(workspaceSlug: string, dealId: string, user_ids: string[]): Promise<TDealDetail> {
    return this.read(this.put(`/api/workspaces/${workspaceSlug}/deals/${dealId}/people/`, { user_ids }));
  }

  addStep(workspaceSlug: string, dealId: string, data: TDealStepPayload): Promise<TDealDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/steps/`, data));
  }

  updateStep(
    workspaceSlug: string,
    stepId: string,
    data: Partial<TDealStepPayload> & { is_done?: boolean }
  ): Promise<TDealDetail> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/deal-steps/${stepId}/`, data));
  }

  removeStep(workspaceSlug: string, stepId: string): Promise<TDealDetail> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/deal-steps/${stepId}/`));
  }

  /** What waits for whoever is signed in, with what's late first. */
  mySteps(workspaceSlug: string, params: { limit: number }): Promise<{ results: TMyDealStep[]; total: number }> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/deal-steps/mine/`, { params }));
  }

  /** Without a `start` it's only marked as won. `closesProposal`: also when the client hasn't answered it yet. */
  win(
    workspaceSlug: string,
    dealId: string,
    start: TDealStart | null,
    closesProposal = false
  ): Promise<TDealStartAnswer> {
    return this.read(
      this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/win/`, { start, closes_proposal: closesProposal })
    );
  }

  startChoices(workspaceSlug: string, dealId: string, starts_on?: string): Promise<TDealStartChoices> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/deals/${dealId}/start/`, { params: { starts_on } }));
  }

  /** For a deal that's won already. */
  start(workspaceSlug: string, dealId: string, data: TDealStart): Promise<TDealStartAnswer> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/start/`, data));
  }

  lose(workspaceSlug: string, dealId: string, data: { reason_id: string; note: string }): Promise<TDealDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/lose/`, data));
  }

  reopen(workspaceSlug: string, dealId: string): Promise<TDealDetail> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/reopen/`));
  }

  // Every change of the stages and the reasons answers with all of them

  stages(workspaceSlug: string): Promise<TDealStages> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/deal-stages/`));
  }

  addStage(workspaceSlug: string, data: Partial<TDealStagePayload>): Promise<TDealStages> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deal-stages/`, data));
  }

  updateStage(workspaceSlug: string, stageId: string, data: Partial<TDealStagePayload>): Promise<TDealStages> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/deal-stages/${stageId}/`, data));
  }

  orderStages(workspaceSlug: string, ids: string[]): Promise<TDealStages> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deal-stages/order/`, { ids }));
  }

  /** Its deals go to `moveTo`. Without one, the server says how many there are. */
  removeStage(workspaceSlug: string, stageId: string, moveTo: string | undefined): Promise<TDealStages> {
    return this.read(
      this.delete(`/api/workspaces/${workspaceSlug}/deal-stages/${stageId}/`, undefined, {
        params: { move_to: moveTo },
      })
    );
  }

  reasons(workspaceSlug: string): Promise<TLostReasons> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/lost-reasons/`));
  }

  addReason(workspaceSlug: string, name: string): Promise<TLostReasons> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/lost-reasons/`, { name }));
  }

  updateReason(
    workspaceSlug: string,
    reasonId: string,
    data: { name?: string; is_archived?: boolean }
  ): Promise<TLostReasons> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/lost-reasons/${reasonId}/`, data));
  }

  async views(workspaceSlug: string): Promise<TDealView[]> {
    const { results } = await this.read<{ results: TDealView[] }>(
      this.get(`/api/workspaces/${workspaceSlug}/deal-views/`)
    );
    return results;
  }

  addView(workspaceSlug: string, data: TDealViewPayload): Promise<TDealView> {
    return this.read(this.post(`/api/workspaces/${workspaceSlug}/deal-views/`, data));
  }

  updateView(workspaceSlug: string, viewId: string, data: Partial<TDealViewPayload>): Promise<TDealView> {
    return this.read(this.patch(`/api/workspaces/${workspaceSlug}/deal-views/${viewId}/`, data));
  }

  removeView(workspaceSlug: string, viewId: string): Promise<void> {
    return this.read(this.delete(`/api/workspaces/${workspaceSlug}/deal-views/${viewId}/`));
  }
}
