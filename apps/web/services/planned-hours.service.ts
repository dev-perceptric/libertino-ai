/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TWorkItemHours } from "@plane/types";
// services
import { APIService } from "@/services/api.service";
import { readAnswer } from "@/services/read-answer";

/** How many hours were planned for a work item, next to the ones that were worked. */
export class PlannedHoursService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private url(workspaceSlug: string, projectId: string, issueId: string): string {
    return `/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/hours/`;
  }

  hours(workspaceSlug: string, projectId: string, issueId: string): Promise<TWorkItemHours> {
    return readAnswer(this.get(this.url(workspaceSlug, projectId, issueId)));
  }

  /** Null takes the planned hours away. */
  plan(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    planned_minutes: number | null
  ): Promise<TWorkItemHours> {
    return readAnswer(this.put(this.url(workspaceSlug, projectId, issueId), { planned_minutes }));
  }
}
