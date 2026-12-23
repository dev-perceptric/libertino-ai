/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { API_BASE_URL } from "@plane/constants";
import type {
  TAIAdminSettings,
  TAIMark,
  TAIModel,
  TAINewWorkItem,
  TAIRecordType,
  TAISettings,
  TAISettingsPayload,
  TAISuggestions,
  TAISummary,
  TAISummaryPeriod,
  TAISummaryRecord,
  TAIUpdateDraft,
  TAIUsage,
  TAIWriteAnswer,
  TAIWritePayload,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** Fails with what the server answered: `error` is written for the reader, `code` says what kind it is. */
export class AIService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private async read<TAnswer>(
    slug: string,
    path: string,
    params: Record<string, string | number> = {}
  ): Promise<TAnswer> {
    return this.get(`/api/workspaces/${slug}/ai/${path}/`, { params })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  private async send<TAnswer>(method: "post" | "patch", slug: string, path: string, data: object): Promise<TAnswer> {
    return this[method](`/api/workspaces/${slug}/ai/${path}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async settings(workspaceSlug: string): Promise<TAISettings> {
    return this.read(workspaceSlug, "settings");
  }

  async updateSettings(workspaceSlug: string, data: TAISettingsPayload): Promise<TAIAdminSettings> {
    return this.send("patch", workspaceSlug, "settings", data);
  }

  async models(workspaceSlug: string): Promise<{ models: TAIModel[] }> {
    return this.read(workspaceSlug, "models");
  }

  async usage(workspaceSlug: string, month?: string): Promise<TAIUsage> {
    return this.read(workspaceSlug, "usage", month ? { month } : {});
  }

  async write(workspaceSlug: string, data: TAIWritePayload): Promise<TAIWriteAnswer> {
    return this.send("post", workspaceSlug, "write", data);
  }

  async summary(
    workspaceSlug: string,
    data: { record_type: TAISummaryRecord; record_id: string; period: TAISummaryPeriod }
  ): Promise<TAISummary> {
    return this.send("post", workspaceSlug, "summary", data);
  }

  async updateDraft(
    workspaceSlug: string,
    data: { project_id: string; company_id: string | null; today: string }
  ): Promise<TAIUpdateDraft> {
    return this.send("post", workspaceSlug, "update-draft", data);
  }

  async suggestWorkItems(
    workspaceSlug: string,
    data: { project_id: string } & ({ notes: string } | { request_issue_id: string })
  ): Promise<TAISuggestions> {
    return this.send("post", workspaceSlug, "work-items", data);
  }

  async addWorkItems(
    workspaceSlug: string,
    data: { id: string; show_client: boolean; items: TAINewWorkItem[] }
  ): Promise<{ added: { id: string; key: string; name: string }[] }> {
    return this.send("post", workspaceSlug, "work-items/add", data);
  }

  /** Says that a text AI wrote is really in use now, and where. */
  async accept(workspaceSlug: string, actionId: string, recordType: TAIRecordType, recordId: string): Promise<void> {
    return this.send("patch", workspaceSlug, `actions/${actionId}`, { record_type: recordType, record_id: recordId });
  }

  /** The newest first. */
  async marks(
    workspaceSlug: string,
    params: { record_type: TAIRecordType; record_id: string; limit: number }
  ): Promise<{ total: number; results: TAIMark[] }> {
    return this.read(workspaceSlug, "actions", params);
  }
}
