/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { isAxiosError } from "axios";
import type { AxiosResponse } from "axios";
// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TAutomationRuleDetail,
  TAutomationRules,
  TAutomationSettings,
  TNewRule,
  TRecordRun,
  TRuleAction,
  TRuleAbout,
  TRuleChange,
  TRuleGroup,
  TRuleMatches,
  TRuleMissing,
  TRuleOptions,
  TRulePart,
  TRulePreview,
  TRuleRecipe,
  TRuleRun,
  TRuleRuns,
  TRuleRunState,
  TRuleTestRecords,
  TRuleTrial,
  TRuleTrigger,
  TRuleWhere,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

type TRefusal = {
  /** A sentence that can be shown as it is */
  error?: string;
  missing?: TRuleMissing[];
  part?: TRulePart;
  index?: number | null;
  changed_by?: string;
  owner_problem?: string;
};

/** What the server said no to, and where in the rule. */
export class RuleError extends Error {
  readonly status?: number;
  readonly error?: string;
  readonly missing?: TRuleMissing[];
  readonly part?: TRulePart;
  readonly index?: number | null;
  readonly changed_by?: string;

  constructor(refusal: TRefusal, status?: number) {
    super(refusal.error ?? "The request failed");
    this.name = "RuleError";
    this.status = status;
    this.error = refusal.error;
    this.missing = refusal.missing;
    this.part = refusal.part;
    this.index = refusal.index;
    this.changed_by = refusal.changed_by;
  }
}

const read = async <TData>(request: Promise<AxiosResponse<TData>>): Promise<TData> => {
  try {
    return (await request).data;
  } catch (error) {
    if (!isAxiosError<TRefusal | undefined>(error)) throw error;
    const refusal = error.response?.data;
    // A server that's down answers with a page
    throw new RuleError(refusal && typeof refusal === "object" ? refusal : {}, error.response?.status);
  }
};

export type TRunsQuery = { state?: TRuleRunState; parent?: string; limit?: number; offset?: number };

export class AutomationRulesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private url(workspaceSlug: string, path: string): string {
    return `/api/workspaces/${workspaceSlug}/${path}`;
  }

  /** All rules, or the ones that work in a project. */
  async list(workspaceSlug: string, projectId?: string): Promise<TAutomationRules> {
    return read(this.get(this.url(workspaceSlug, "automations/"), { params: { project: projectId } }));
  }

  async retrieve(workspaceSlug: string, ruleId: string): Promise<TAutomationRuleDetail> {
    return read(this.get(this.url(workspaceSlug, `automations/${ruleId}/`)));
  }

  async create(workspaceSlug: string, data: TNewRule): Promise<TAutomationRuleDetail> {
    return read(this.post(this.url(workspaceSlug, "automations/"), data));
  }

  /** A new `state` or `take_over` goes without a `version`, everything else needs the one it was read with. */
  async update(workspaceSlug: string, ruleId: string, data: TRuleChange): Promise<TAutomationRuleDetail> {
    return read(this.patch(this.url(workspaceSlug, `automations/${ruleId}/`), data));
  }

  async remove(workspaceSlug: string, ruleId: string): Promise<void> {
    return read(this.delete(this.url(workspaceSlug, `automations/${ruleId}/`)));
  }

  async options(workspaceSlug: string): Promise<TRuleOptions> {
    return read(this.get(this.url(workspaceSlug, "automations/options/")));
  }

  /** How many records a list has now. */
  async matches(
    workspaceSlug: string,
    data: TRuleWhere & { about: TRuleAbout; conditions: TRuleGroup }
  ): Promise<TRuleMatches> {
    return read(this.post(this.url(workspaceSlug, "automations/matches/"), data));
  }

  /** How one step would read, for a rule that may not be saved yet. */
  async preview(
    workspaceSlug: string,
    data: TRuleWhere & { trigger: TRuleTrigger; action: TRuleAction; record_id?: string }
  ): Promise<TRulePreview> {
    return read(this.post(this.url(workspaceSlug, "automations/preview/"), data));
  }

  async testRecords(workspaceSlug: string, ruleId: string, search?: string): Promise<TRuleTestRecords> {
    return read(this.get(this.url(workspaceSlug, `automations/${ruleId}/test/`), { params: { search } }));
  }

  /** What the rule would do. Nothing changes. */
  async test(workspaceSlug: string, ruleId: string, recordId?: string): Promise<TRuleTrial> {
    return read(this.post(this.url(workspaceSlug, `automations/${ruleId}/test/`), { record_id: recordId }));
  }

  /** Emails the message of one step to the person who asks. */
  async sendToMe(workspaceSlug: string, ruleId: string, step: number, recordId?: string): Promise<void> {
    return read(
      this.post(this.url(workspaceSlug, `automations/${ruleId}/test/`), { record_id: recordId, send_to_me: step })
    );
  }

  async runs(workspaceSlug: string, ruleId: string, params: TRunsQuery): Promise<TRuleRuns> {
    return read(this.get(this.url(workspaceSlug, `automations/${ruleId}/runs/`), { params }));
  }

  async retry(workspaceSlug: string, runId: string): Promise<TRuleRun> {
    return read(this.post(this.url(workspaceSlug, `automation-runs/${runId}/retry/`), {}));
  }

  /** What rules did with one record. */
  async recordRuns(workspaceSlug: string, recordType: string, recordId: string): Promise<TRecordRun[]> {
    const { results } = await read<{ results: TRecordRun[] }>(
      this.get(this.url(workspaceSlug, "automation-runs/"), {
        params: { record_type: recordType, record_id: recordId },
      })
    );
    return results;
  }

  async recipes(workspaceSlug: string, projectId?: string): Promise<TRuleRecipe[]> {
    const { recipes } = await read<{ recipes: TRuleRecipe[] }>(
      this.get(this.url(workspaceSlug, "automation-recipes/"), { params: { project: projectId } })
    );
    return recipes;
  }

  async settings(workspaceSlug: string): Promise<TAutomationSettings> {
    return read(this.get(this.url(workspaceSlug, "automation-settings/")));
  }

  async updateSettings(workspaceSlug: string, isPaused: boolean): Promise<TAutomationSettings> {
    return read(this.patch(this.url(workspaceSlug, "automation-settings/"), { is_paused: isPaused }));
  }
}
