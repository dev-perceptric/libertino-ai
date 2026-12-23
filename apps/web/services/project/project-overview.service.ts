/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TProjectOverview, TProjectUpdatePayload } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class ProjectOverviewService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** `today` is the reader's own day, which can differ from the server's. */
  async overview(workspaceSlug: string, projectId: string, today: string): Promise<TProjectOverview> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/overview/`, { params: { today } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async postUpdate(workspaceSlug: string, projectId: string, data: TProjectUpdatePayload): Promise<{ id: string }> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/updates/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async editUpdate(
    workspaceSlug: string,
    projectId: string,
    updateId: string,
    data: TProjectUpdatePayload
  ): Promise<void> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/updates/${updateId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteUpdate(workspaceSlug: string, projectId: string, updateId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/updates/${updateId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
