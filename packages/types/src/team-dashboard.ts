/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAmount } from "./time-tracking";
import type { TReportCompare, TReportDays, TReportIgnored, TReportPeriod } from "./reports";

export type TChartMeasure = "open" | "done" | "waiting" | "late" | "hours" | "worth";

/** Empty: one number. */
export type TChartSplit = "" | "client" | "person" | "project" | "status" | "week";

export type TChartKind = "number" | "bars" | "donut" | "line";

export type TDashboardChart = {
  id: string;
  /** Empty: the app names it after what it counts. */
  name: string;
  measure: TChartMeasure;
  split: TChartSplit;
  kind: TChartKind;
  /** Out of four columns */
  width: number;
};

/** A saved report on a dashboard. Its name is the report's, unless someone gave it another one. */
export type TDashboardReportChart = Pick<TDashboardChart, "id" | "name" | "width"> & { report_id: string };

export type TDashboardItem = TDashboardChart | TDashboardReportChart;

export type TDashboardPayload = {
  /** Empty: the ready-made dashboard. */
  name: string;
  charts: TDashboardItem[];
  /** For all charts together. Empty: each chart has its own dates. */
  period: Partial<TReportPeriod> & { compare?: TReportCompare };
  /** Null is no client, or nobody */
  filters: Partial<Record<"client" | "project" | "person", (string | null)[]>>;
};

export type TDashboard = TDashboardPayload & {
  id: string;
  can_edit: boolean;
};

export type TChartRow = {
  /** The id of a client, person or project, a status, or the first day of a week. Empty: none of them. */
  key: string | null;
  name: string | null;
  value: number;
};

/** Minutes for hours, money for worth, and work items for the rest. */
export type TDashboardChartData = {
  /** Can be less than its rows together, because work that two people share counts for both. */
  total: number;
  rows: TChartRow[];
  /** What the work is worth in other currencies than the workspace's, which aren't in the total. */
  others?: TAmount[];
  /** The real dates, when the whole dashboard has a period */
  period?: TReportDays;
  compare?: TReportDays & { total: number; rows: TChartRow[] };
  ignored?: TReportIgnored[];
};
