/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { AxiosResponse } from "axios";
// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TApprovalPerson,
  TApprovedWeeks,
  TNewTimeEntry,
  TProjectLines,
  TSentBackEntry,
  TSentWeek,
  TTimeChange,
  TTimeChanged,
  TTimeChangeEntry,
  TTimeChanges,
  TTimeEntry,
  TTimeReportParams,
  TTimeSettings,
  TTimeSettingsPayload,
  TTimeWeek,
  TUnfinishedTime,
  TWeekReview,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** Time without a work item, whole weeks, and saying yes to them. Failures are the server's answer. */
export class TimeWeeksService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** The answer. Without a connection the failure is empty. */
  private async read<TData>(request: Promise<AxiosResponse<TData>>): Promise<TData> {
    return request
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  private url(workspaceSlug: string, path: string): string {
    return `/api/workspaces/${workspaceSlug}/time/${path}`;
  }

  // Time

  /** `today` is the reader's own day. What a fixed price has earned depends on it. */
  async addEntry(workspaceSlug: string, data: TNewTimeEntry, today: string): Promise<TTimeEntry> {
    return this.read(this.post(this.url(workspaceSlug, "entries/"), data, { params: { today } }));
  }

  /** Where time without a work item can go on this day. */
  async projectLines(
    workspaceSlug: string,
    projectId: string,
    params: { date: string; user_id?: string }
  ): Promise<TProjectLines> {
    return this.read(this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/time/lines/`, { params }));
  }

  async unfinished(workspaceSlug: string): Promise<{ results: TUnfinishedTime[]; total: number }> {
    return this.read(this.get(this.url(workspaceSlug, "unfinished/")));
  }

  async finish(workspaceSlug: string, timerId: string, data: TNewTimeEntry): Promise<TTimeEntry> {
    return this.read(this.post(this.url(workspaceSlug, `unfinished/${timerId}/`), data));
  }

  async throwUnfinishedAway(workspaceSlug: string, timerId: string): Promise<void> {
    return this.read(this.delete(this.url(workspaceSlug, `unfinished/${timerId}/`)));
  }

  // Many at once

  /** The ids behind a list, at most 1,000. */
  async entryIds(
    workspaceSlug: string,
    params: TTimeReportParams & { client?: string }
  ): Promise<{ ids: string[]; total: number }> {
    return this.read(this.get(this.url(workspaceSlug, "entries/"), { params: { ...params, only: "ids" } }));
  }

  async changeMany(workspaceSlug: string, entry_ids: string[], changes: TTimeChanges): Promise<TTimeChanged> {
    return this.read(this.post(this.url(workspaceSlug, "entries/change/"), { entry_ids, changes }));
  }

  async deleteMany(workspaceSlug: string, entry_ids: string[]): Promise<TTimeChanged> {
    return this.read(this.post(this.url(workspaceSlug, "entries/change/"), { entry_ids, delete: true }));
  }

  async changes(
    workspaceSlug: string,
    limit: number,
    offset: number
  ): Promise<{ results: TTimeChange[]; total: number }> {
    return this.read(this.get(this.url(workspaceSlug, "changes/"), { params: { limit, offset } }));
  }

  async change(workspaceSlug: string, changeId: string): Promise<TTimeChange & { entries: TTimeChangeEntry[] }> {
    return this.read(this.get(this.url(workspaceSlug, `changes/${changeId}/`)));
  }

  // One week

  /** The week with this day in it. Left out: this week, and the reader's own. */
  async week(workspaceSlug: string, params: { day?: string; user_id?: string }): Promise<TTimeWeek> {
    return this.read(this.get(this.url(workspaceSlug, "week/"), { params }));
  }

  /** Whose weeks the reader can open next to their own. */
  async weekPeople(workspaceSlug: string): Promise<{ results: TApprovalPerson[]; total: number }> {
    return this.read(this.get(this.url(workspaceSlug, "week/people/")));
  }

  async sendWeek(workspaceSlug: string, first_day: string): Promise<TSentWeek> {
    return this.read(this.post(this.url(workspaceSlug, "weeks/send/"), { first_day }));
  }

  async takeWeekBack(workspaceSlug: string, first_day: string): Promise<TSentWeek> {
    return this.read(this.post(this.url(workspaceSlug, "weeks/withdraw/"), { first_day }));
  }

  // Saying yes

  async review(workspaceSlug: string, weekId: string): Promise<TWeekReview> {
    return this.read(this.get(this.url(workspaceSlug, `weeks/${weekId}/`)));
  }

  /** Approves the week, except the entries in `send_back`. `version` is what the approver looked at. */
  async decide(
    workspaceSlug: string,
    weekId: string,
    data: { version: string; send_back: TSentBackEntry[] }
  ): Promise<TWeekReview> {
    return this.read(this.post(this.url(workspaceSlug, `weeks/${weekId}/decide/`), data));
  }

  /** At most 50 at once. */
  async approveUnmarked(workspaceSlug: string, week_ids: string[]): Promise<TApprovedWeeks> {
    return this.read(this.post(this.url(workspaceSlug, "weeks/approve-unmarked/"), { week_ids }));
  }

  /** `left` are hours on an invoice, which stay approved. */
  async reopenWeek(workspaceSlug: string, weekId: string, note: string): Promise<{ reopened: number; left: number }> {
    return this.read(this.post(this.url(workspaceSlug, `weeks/${weekId}/reopen/`), { note }));
  }

  async reopenEntry(workspaceSlug: string, entryId: string, note: string): Promise<void> {
    return this.read(this.post(this.url(workspaceSlug, `entries/${entryId}/reopen/`), { note }));
  }

  /** For the owner of the budget these hours are on. */
  async sendBack(workspaceSlug: string, entry_ids: string[], note: string): Promise<{ sent_back: number }> {
    return this.read(this.post(this.url(workspaceSlug, "entries/send-back/"), { entry_ids, note }));
  }

  // Settings

  async settings(workspaceSlug: string): Promise<TTimeSettings> {
    return this.read(this.get(this.url(workspaceSlug, "settings/")));
  }

  async updateSettings(workspaceSlug: string, data: TTimeSettingsPayload): Promise<TTimeSettings> {
    return this.read(this.patch(this.url(workspaceSlug, "settings/"), data));
  }
}
