/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TBulkChange, TBulkChangeInput, TBulkPreview } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** Changes to many work items at once. */
export class BulkChangesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** The person's newest change, while it runs or can still be undone. */
  async latest(workspaceSlug: string): Promise<TBulkChange | null> {
    return this.get(`/api/workspaces/${workspaceSlug}/bulk-changes/`)
      .then((response) => response?.data?.change)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async change(workspaceSlug: string, changeId: string): Promise<TBulkChange> {
    return this.get(`/api/workspaces/${workspaceSlug}/bulk-changes/${changeId}/`)
      .then((response) => response?.data?.change)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async run(workspaceSlug: string, issueIds: string[], input: TBulkChangeInput): Promise<TBulkChange> {
    return this.post(`/api/workspaces/${workspaceSlug}/bulk-changes/`, { ...input, issue_ids: issueIds })
      .then((response) => response?.data?.change)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** What a change would do. Saves nothing. */
  async preview(workspaceSlug: string, issueIds: string[], input: TBulkChangeInput): Promise<TBulkPreview> {
    return this.post(`/api/workspaces/${workspaceSlug}/bulk-changes/`, {
      ...input,
      issue_ids: issueIds,
      preview: true,
    })
      .then((response) => response?.data?.preview)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async undo(workspaceSlug: string, changeId: string): Promise<TBulkChange> {
    return this.post(`/api/workspaces/${workspaceSlug}/bulk-changes/${changeId}/undo/`)
      .then((response) => response?.data?.change)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
