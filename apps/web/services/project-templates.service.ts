/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TCopyProjectPayload,
  TProjectBuild,
  TProjectCopyDescription,
  TProjectTemplate,
  TProjectTemplateChanges,
  TProjectTemplateDescription,
  TSaveTemplatePayload,
  TUseTemplatePayload,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** What the server said, with its status, so a screen can tell "not allowed" from "no connection". */
export type TTemplateError = { error?: string; field?: string; status?: number };

type TFailedResponse = { response?: { status?: number; data?: unknown } };

const toTemplateError = (error: unknown): TTemplateError => {
  const response = (error as TFailedResponse | undefined)?.response;
  // A crash or a proxy answers with a page of text, which nobody should see
  const data = typeof response?.data === "object" && response.data ? response.data : {};
  return { ...data, status: response?.status };
};

/** The most a workspace can list at once. */
const ALL = 200;

export class ProjectTemplatesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private async answer<TData>(request: Promise<{ data: TData }>): Promise<TData> {
    try {
      const response = await request;
      return response.data;
    } catch (error) {
      throw toTemplateError(error);
    }
  }

  async templates(workspaceSlug: string, archived: boolean): Promise<TProjectTemplate[]> {
    const page = await this.answer<{ results: TProjectTemplate[] }>(
      this.get(`/api/workspaces/${workspaceSlug}/project-templates/`, {
        params: { limit: ALL, ...(archived ? { archived: 1 } : {}) },
      })
    );
    return page.results;
  }

  async change(workspaceSlug: string, id: string, data: TProjectTemplateChanges): Promise<TProjectTemplate> {
    return this.answer(this.patch(`/api/workspaces/${workspaceSlug}/project-templates/${id}/`, data));
  }

  async remove(workspaceSlug: string, id: string): Promise<void> {
    await this.answer(this.delete(`/api/workspaces/${workspaceSlug}/project-templates/${id}/`));
  }

  async use(workspaceSlug: string, id: string, data: TUseTemplatePayload): Promise<TProjectBuild> {
    return this.answer(this.post(`/api/workspaces/${workspaceSlug}/project-templates/${id}/use/`, data));
  }

  async build(workspaceSlug: string, buildId: string): Promise<TProjectBuild> {
    return this.answer(this.get(`/api/workspaces/${workspaceSlug}/project-templates/jobs/${buildId}/`));
  }

  async describe(workspaceSlug: string, projectId: string): Promise<TProjectTemplateDescription> {
    return this.answer(this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/save-as-template/`));
  }

  async save(workspaceSlug: string, projectId: string, data: TSaveTemplatePayload): Promise<TProjectTemplate> {
    return this.answer(this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/save-as-template/`, data));
  }

  async describeCopy(workspaceSlug: string, projectId: string): Promise<TProjectCopyDescription> {
    return this.answer(this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/copy/`));
  }

  async copy(workspaceSlug: string, projectId: string, data: TCopyProjectPayload): Promise<TProjectBuild> {
    return this.answer(this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/copy/`, data));
  }
}
