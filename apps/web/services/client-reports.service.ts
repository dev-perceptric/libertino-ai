/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TClientReport,
  TClientReportChange,
  TClientReportCopy,
  TClientReportList,
  TClientReportSettings,
  TClientReportState,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

export type TNewClientReport = { client_id: string; first_day: string; last_day: string };

/** Why something didn't work, and what to do with it: the report that's there already, or how it is now. */
export type TClientReportProblem = {
  status?: number;
  error?: string;
  field?: string;
  code?: "exists" | "changed" | "published";
  id?: string;
  report?: TClientReport;
};

/** Reports for clients, for the people who make them. */
export class ClientReportsService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private at(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/client-reports/${path}`;
  }

  list(
    workspaceSlug: string,
    params: { client?: string; state?: TClientReportState; limit: number; offset: number }
  ): Promise<TClientReportList> {
    return readApi(this.get(this.at(workspaceSlug), { params }));
  }

  retrieve(workspaceSlug: string, reportId: string): Promise<TClientReport> {
    return readApi(this.get(this.at(workspaceSlug, `${reportId}/`)));
  }

  create(workspaceSlug: string, data: TNewClientReport): Promise<TClientReport> {
    return readApi(this.post(this.at(workspaceSlug), data));
  }

  /** `edit` is the version that was open. */
  update(workspaceSlug: string, reportId: string, edit: number, data: TClientReportChange): Promise<TClientReport> {
    return readApi(this.patch(this.at(workspaceSlug, `${reportId}/`), { ...data, edit }));
  }

  remove(workspaceSlug: string, reportId: string): Promise<void> {
    return readApi(this.delete(this.at(workspaceSlug, `${reportId}/`)));
  }

  publish(workspaceSlug: string, reportId: string, data: { edit: number; seen: string }): Promise<TClientReport> {
    return readApi(this.post(this.at(workspaceSlug, `${reportId}/publish/`), data));
  }

  /** A draft of the next version. */
  correct(workspaceSlug: string, reportId: string): Promise<TClientReport> {
    return readApi(this.post(this.at(workspaceSlug, `${reportId}/correct/`)));
  }

  pdf(workspaceSlug: string, reportId: string, copy: TClientReportCopy): Promise<Blob> {
    return readApi(
      this.get(this.at(workspaceSlug, `${reportId}/pdf/`), { params: { copy }, responseType: "blob" })
    );
  }

  settings(workspaceSlug: string, clientId: string): Promise<TClientReportSettings> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/clients/${clientId}/report-settings/`));
  }

  saveSettings(
    workspaceSlug: string,
    clientId: string,
    data: Partial<Pick<TClientReportSettings, "makes_drafts" | "person_id">>
  ): Promise<TClientReportSettings> {
    return readApi(this.patch(`/api/workspaces/${workspaceSlug}/clients/${clientId}/report-settings/`, data));
  }
}
