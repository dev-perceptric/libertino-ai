/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TReport,
  TReportDefinition,
  TReportFormat,
  TReportJob,
  TReportKey,
  TReportList,
  TReportPayload,
  TReportQuestion,
  TReportRecords,
  TReportResult,
  TReportSchedule,
  TReportSchedulePayload,
  TReportSources,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** `today` is the reader's own day, and `week_start` the first day of their week, where Sunday is 0. */
export type TReportReader = { today: string; week_start: number };

type TPage = { limit: number; offset: number };

export type TReportExportPayload = TReportReader & {
  format: TReportFormat;
  name: string;
  definition?: TReportDefinition;
  /** The words of the file, in the reader's language */
  labels: Record<string, string>;
};

/** The file, or the address its link goes to once it's ready. */
export type TReportFile = { file: Blob } | { email: string };

/** Why something didn't work: the server's words, the setting they're about, and what to do with it. */
export type TReportError = {
  status?: number;
  error?: string;
  field?: string;
  code?: "outside" | "changed";
  emails?: string[];
};

const ACCEPTED = 202;

/** A server that's down may answer with a page instead. */
const readJson = async (blob: Blob): Promise<object | undefined> => {
  try {
    return JSON.parse(await blob.text());
  } catch {
    return undefined;
  }
};

const toReportError = (error: unknown, answer?: object): TReportError => {
  const response = (error as { response?: { status: number; data?: object } }).response;
  return { ...(answer ?? response?.data), status: response?.status };
};

export class ReportsService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(
    workspaceSlug: string,
    params: { show?: "all" | "mine" | "unused"; project?: string; limit?: number }
  ): Promise<TReportList> {
    return this.get(`/api/workspaces/${workspaceSlug}/reports/`, { params })
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async retrieve(workspaceSlug: string, reportId: string): Promise<TReport> {
    return this.get(`/api/workspaces/${workspaceSlug}/reports/${reportId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async create(workspaceSlug: string, data: TReportPayload): Promise<TReport> {
    return this.post(`/api/workspaces/${workspaceSlug}/reports/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async update(workspaceSlug: string, reportId: string, data: Partial<TReportPayload>): Promise<TReport> {
    return this.patch(`/api/workspaces/${workspaceSlug}/reports/${reportId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async remove(workspaceSlug: string, reportId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/reports/${reportId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  /** What a report can be about, and the things to pick from. */
  async sources(workspaceSlug: string): Promise<TReportSources> {
    return this.get(`/api/workspaces/${workspaceSlug}/reports/sources/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  /** The numbers, or a job to ask for them later when it takes longer. */
  async run(
    workspaceSlug: string,
    data: TReportQuestion & TReportReader & TPage
  ): Promise<TReportResult | TReportJob> {
    return this.post(`/api/workspaces/${workspaceSlug}/reports/run/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async jobAnswer(workspaceSlug: string, job: string): Promise<TReportResult | TReportJob> {
    return this.get(`/api/workspaces/${workspaceSlug}/reports/run/`, { params: { job } })
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  /** What's behind a number. */
  async records(
    workspaceSlug: string,
    data: TReportQuestion & TReportReader & TPage & { keys: TReportKey[]; column: string }
  ): Promise<TReportRecords> {
    return this.post(`/api/workspaces/${workspaceSlug}/reports/records/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async export(workspaceSlug: string, data: TReportExportPayload, reportId?: string): Promise<TReportFile> {
    try {
      const response = await this.post(
        `/api/workspaces/${workspaceSlug}/reports/${reportId ? `${reportId}/` : ""}export/`,
        data,
        { responseType: "blob" }
      );
      return response.status === ACCEPTED ? JSON.parse(await response.data.text()) : { file: response.data };
    } catch (error) {
      const answer = (error as { response?: { data?: Blob } }).response?.data;
      // Asking for a file, the reason comes as a file too
      throw toReportError(error, answer instanceof Blob ? await readJson(answer) : undefined);
    }
  }

  exportUrl(workspaceSlug: string, exportId: string): string {
    return `${this.baseURL}/api/workspaces/${workspaceSlug}/reports/exports/${exportId}/`;
  }

  async schedule(workspaceSlug: string, reportId: string): Promise<TReportSchedule> {
    return this.get(`/api/workspaces/${workspaceSlug}/reports/${reportId}/schedule/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async saveSchedule(
    workspaceSlug: string,
    reportId: string,
    data: TReportSchedulePayload
  ): Promise<TReportSchedule> {
    return this.put(`/api/workspaces/${workspaceSlug}/reports/${reportId}/schedule/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async stopSending(workspaceSlug: string, reportId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/reports/${reportId}/schedule/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }

  async sendTest(workspaceSlug: string, reportId: string, format: TReportFormat): Promise<{ email: string }> {
    return this.post(`/api/workspaces/${workspaceSlug}/reports/${reportId}/schedule/test/`, { format })
      .then((response) => response?.data)
      .catch((error) => {
        throw toReportError(error);
      });
  }
}
