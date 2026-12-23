/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TPageShare, TPageShareComment, TPageShareComments, TPageShares, TProjectPageShares } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** The team's side of pages shared with a client. */
export class SharedPagesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** Which pages of a project clients can read. */
  async projectShares(workspaceSlug: string, projectId: string): Promise<TProjectPageShares> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/page-shares/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async shares(workspaceSlug: string, projectId: string, pageId: string): Promise<TPageShares> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/share/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async share(workspaceSlug: string, projectId: string, pageId: string, companyId: string): Promise<TPageShare> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/share/`, {
      company_id: companyId,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async setCanComment(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    shareId: string,
    canComment: boolean
  ): Promise<TPageShare> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/share/${shareId}/`, {
      can_comment: canComment,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async stop(workspaceSlug: string, projectId: string, pageId: string, shareId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/share/${shareId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Oldest first. */
  async comments(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    shareId: string,
    params: { limit: number; offset: number }
  ): Promise<TPageShareComments> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/share/${shareId}/comments/`,
      { params }
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async comment(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    shareId: string,
    text: string
  ): Promise<TPageShareComment> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/share/${shareId}/comments/`,
      { text }
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
