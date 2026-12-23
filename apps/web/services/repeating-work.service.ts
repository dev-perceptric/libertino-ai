/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TRepeatDatesParams, TRepeatRule, TRepeatRuleList, TRepeatRulePayload } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class RepeatingWorkService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private url(workspaceSlug: string, projectId: string): string {
    return `/api/workspaces/${workspaceSlug}/projects/${projectId}/repeat-rules/`;
  }

  private async answer<TData>(request: Promise<{ data: TData }>): Promise<TData> {
    try {
      const response = await request;
      return response.data;
    } catch (error) {
      throw (error as { response?: { data?: unknown } } | undefined)?.response?.data;
    }
  }

  async rules(
    workspaceSlug: string,
    projectId: string,
    params: { work_item?: string; limit?: number; offset?: number } = {}
  ): Promise<TRepeatRuleList> {
    return this.answer(this.get(this.url(workspaceSlug, projectId), { params }));
  }

  async add(
    workspaceSlug: string,
    projectId: string,
    data: TRepeatRulePayload & { work_item: string }
  ): Promise<TRepeatRule> {
    return this.answer(this.post(this.url(workspaceSlug, projectId), data));
  }

  async change(
    workspaceSlug: string,
    projectId: string,
    ruleId: string,
    data: Partial<TRepeatRulePayload> & { paused?: boolean }
  ): Promise<TRepeatRule> {
    return this.answer(this.patch(`${this.url(workspaceSlug, projectId)}${ruleId}/`, data));
  }

  async remove(workspaceSlug: string, projectId: string, ruleId: string): Promise<void> {
    await this.answer(this.delete(`${this.url(workspaceSlug, projectId)}${ruleId}/`));
  }

  /** The next three dates of a rule that isn't saved yet, or that has changes. */
  async dates(workspaceSlug: string, projectId: string, params: TRepeatDatesParams): Promise<string[]> {
    const { dates } = await this.answer<{ dates: string[] }>(
      this.get(`${this.url(workspaceSlug, projectId)}dates/`, {
        params,
        // Weekdays go as weekdays=0&weekdays=3
        paramsSerializer: { indexes: null },
      })
    );
    return dates;
  }
}
