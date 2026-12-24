/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAmount } from "./time-tracking";
import type { TReportCompare, TReportDays, TReportIgnored, TReportPeriod } from "./reports";

export type TChartMeasure =
  | "open"
  | "done"
  | "waiting"
  | "late"
  | "hours"
  | "worth"
  | "earned"
  | "cost"
  | "profit"
  | "margin"
  | "price_per_hour"
  | "earned_and_cost"
  | "invoiced"
  | "to_invoice"
  | "unpaid"
  | "overdue"
  | "busy"
  | "hours_left"
  | "attention"
  | "open_deals";

/** Empty: one number. */
export type TChartSplit = "" | "client" | "person" | "project" | "status" | "week" | "budget" | "month";

export type TChartKind = "number" | "bars" | "columns" | "donut" | "line" | "list";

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
  /** Which one that comes with the workspace. Those can go without a name. */
  ready_made: "agency" | "money" | "";
  can_edit: boolean;
};

export type TChartRow = {
  /** The id of a client, person, project or budget, a status, or the first day of a week or month. Empty: none of them. */
  key: string | null;
  name: string | null;
  /** Null: nobody can work it out, such as the margin of a month without work */
  value: number | null;
  /** The two columns of what was earned and what it cost */
  parts?: TChartRow[];
  /** Why a budget needs a look, and its page */
  reason?: string;
  url?: string;
};

/** Minutes, an amount, a percentage or how many there are. See `measures.ts` of the dashboards. */
export type TDashboardChartData = {
  /** Can be less than its rows together, because work that two people share counts for both. Null: nothing to compare with. */
  total: number | null;
  rows: TChartRow[];
  /** What the work is worth in other currencies than the workspace's, which aren't in the total. */
  others?: TAmount[];
  /** Of budgets that need a look: whether there are any budgets at all */
  has_budgets?: boolean;
  /** The real dates, when the whole dashboard has a period */
  period?: TReportDays;
  compare?: TReportDays & { total: number | null; cost_total?: number; rows: TChartRow[] };
  ignored?: TReportIgnored[];
  /** Time that earns nothing yet, because nobody approved it */
  waiting_minutes?: number;
  /** Why there's no total: there's more than one currency in it */
  problem?: "currencies";
  /** Parts without a bar, because of other currencies */
  left_out?: Pick<TChartRow, "key" | "name">[];
  /** Whose hours count as nothing, because nobody knows what they cost */
  people_without?: { user_id: string; name: string; minutes: number }[];
  /** Of earned and cost: the second one, and what it is in other currencies */
  cost_total?: number;
  other_costs?: TAmount[];
};
