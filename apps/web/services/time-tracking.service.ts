/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TNewTimeEntry,
  TStartedTimer,
  TTimeEntry,
  TTimeEntryPayload,
  TTimer,
  TTimerWork,
  TTimeReport,
  TTimeReportParams,
  TWorkItemTime,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class TimeTrackingService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async timer(workspaceSlug: string): Promise<TTimer | null> {
    return this.get(`/api/workspaces/${workspaceSlug}/timer/`)
      .then((response) => response?.data?.timer)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** With `save_current`, the timer that is already going is saved first. */
  async startTimer(
    workspaceSlug: string,
    data: TTimerWork & { save_current?: boolean; date?: string }
  ): Promise<TStartedTimer> {
    return this.post(`/api/workspaces/${workspaceSlug}/timer/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Pause or resume it, or say what it's for. */
  async updateTimer(workspaceSlug: string, data: TTimerWork & { is_running?: boolean }): Promise<TTimer> {
    return this.patch(`/api/workspaces/${workspaceSlug}/timer/`, data)
      .then((response) => response?.data?.timer)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** With `later`, only the minutes and the day are saved, and it waits under To finish. */
  async saveTimer(
    workspaceSlug: string,
    data: (TTimeEntryPayload & TTimerWork) | ({ later: true; minutes: number; date: string } & TTimerWork)
  ): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/timer/stop/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async throwTimerAway(workspaceSlug: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/timer/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** `today` is the reader's own day. What a fixed price has earned depends on it. */
  async workItemTime(workspaceSlug: string, projectId: string, issueId: string, today: string): Promise<TWorkItemTime> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/time/`, {
      params: { today },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async logTime(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    data: TTimeEntryPayload
  ): Promise<TWorkItemTime> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/time/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateEntry(workspaceSlug: string, entryId: string, data: Partial<TNewTimeEntry>): Promise<void> {
    return this.patch(`/api/workspaces/${workspaceSlug}/time/entries/${entryId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteEntry(workspaceSlug: string, entryId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/time/entries/${entryId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async report(workspaceSlug: string, params: TTimeReportParams): Promise<TTimeReport> {
    return this.get(`/api/workspaces/${workspaceSlug}/time/`, { params })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** `client` is a client's id, or "none" for work without one. */
  async entries(
    workspaceSlug: string,
    params: TTimeReportParams & { client?: string; limit?: number; offset?: number }
  ): Promise<{ total: number; entries: TTimeEntry[] }> {
    return this.get(`/api/workspaces/${workspaceSlug}/time/entries/`, { params })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
