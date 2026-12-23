/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TProjectClosePayload, TProjectClosing } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** Closing a project and opening it again. */
export class ProjectClosingService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** What's still open, who the clients are, and whether it's closed already. */
  async closing(workspaceSlug: string, projectId: string): Promise<TProjectClosing> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/close/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async close(workspaceSlug: string, projectId: string, data: TProjectClosePayload): Promise<TProjectClosing> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/close/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async reopen(workspaceSlug: string, projectId: string): Promise<TProjectClosing> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/close/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
