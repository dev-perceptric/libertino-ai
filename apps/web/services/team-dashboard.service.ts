/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TAnswerRecords,
  TChartMeasure,
  TChartSplit,
  TDashboard,
  TDashboardChartData,
  TDashboardPayload,
  TReportPage,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** The part of a chart that was clicked. Without a key it's the whole number. */
export type TChartRecordsQuery = {
  measure: TChartMeasure;
  split: TChartSplit;
  today: string;
  week_start: number;
  key?: string | null;
  /** Which of the two columns of a month */
  part?: "earned" | "cost";
  currency?: string;
  limit: number;
  offset: number;
};

export class TeamDashboardService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(workspaceSlug: string): Promise<TDashboard[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/dashboards/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async create(workspaceSlug: string, data: TDashboardPayload): Promise<TDashboard> {
    return this.post(`/api/workspaces/${workspaceSlug}/dashboards/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async update(workspaceSlug: string, dashboardId: string, data: Partial<TDashboardPayload>): Promise<TDashboard> {
    return this.patch(`/api/workspaces/${workspaceSlug}/dashboards/${dashboardId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async remove(workspaceSlug: string, dashboardId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/dashboards/${dashboardId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** `choices` are the period and filters of the whole dashboard. `today` is the reader's own day, and `week_start` the first day of their week, where Sunday is 0. */
  async chart(
    workspaceSlug: string,
    data: { measure: TChartMeasure; split: TChartSplit; today: string; week_start: number },
    choices: [string, string][] = []
  ): Promise<TDashboardChartData> {
    const params = new URLSearchParams([
      ...Object.entries(data).map(([key, value]): [string, string] => [key, String(value)]),
      ...choices,
    ]);
    return this.get(`/api/workspaces/${workspaceSlug}/dashboards/chart/`, { params })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** What a bar or a number is made of. */
  records(
    workspaceSlug: string,
    data: TChartRecordsQuery,
    { period, compare: _compare, ...filters }: TReportPage
  ): Promise<TAnswerRecords> {
    const { key, start, end } = period ?? {};
    return readApi(
      this.post(`/api/workspaces/${workspaceSlug}/dashboards/chart/records/`, {
        ...data,
        ...filters,
        ...(key ? { period: key } : {}),
        ...(start && end ? { start, end } : {}),
      })
    );
  }
}
