/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAnswerRecord } from "./answers";
import type { TAmount } from "./time-tracking";

export type TReportSourceKey = "hours" | "work_items" | "projects" | "clients";

export type TReportChartKind = "table" | "number" | "bars" | "line" | "stacked" | "donut";

/** What a value is, and with that how to write it. */
export type TReportFieldKind =
  | "date"
  | "time"
  | "client"
  | "project"
  | "person"
  | "work_item"
  | "text"
  | "bool"
  | "state"
  | "state_group"
  | "priority"
  | "label"
  | "health"
  | "minutes"
  | "hours"
  | "share"
  | "count"
  | "money";

export type TReportPeriodKey =
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "this_year"
  | "last_year"
  | "last_30_days"
  | "last_90_days"
  | "last_12_months"
  | "custom";

export type TReportPeriod = {
  key: TReportPeriodKey;
  /** Only for your own dates */
  start?: string;
  end?: string;
};

export type TReportFilterOp = "is" | "is_not" | "contains" | "more" | "less" | "empty" | "not_empty";

/** A list of ids or choices, where null is nothing, such as work without a client. */
export type TReportFilterValue = (string | null)[] | string | number | boolean | null;

export type TReportFilter = { field: string; op: TReportFilterOp; value: TReportFilterValue };

export type TReportSort = { column: string; descending: boolean };

export type TReportDefinition = {
  source: TReportSourceKey;
  /** The date the period is about. Empty: as it is now. */
  date: string;
  period: Partial<TReportPeriod>;
  filters: TReportFilter[];
  groups: string[];
  columns: string[];
  sort: Partial<TReportSort>;
  chart: { kind: TReportChartKind; column?: string };
};

export type TReportColumn = {
  key: string;
  kind: TReportFieldKind;
  is_number: boolean;
  is_share: boolean;
  /** It's about now, whatever the period */
  is_now: boolean;
  can_sort: boolean;
};

export type TReportField = { key: string; kind: TReportFieldKind; ops: TReportFilterOp[] };

export type TReportSource = {
  key: TReportSourceKey;
  dates: string[];
  can_be_now: boolean;
  /** Each row has a name, so it can be a bar without a split */
  names_rows: boolean;
  groups: string[];
  charts: TReportChartKind[];
  columns: TReportColumn[];
  filters: TReportField[];
  starts: { key: string; definition: TReportDefinition }[];
};

export type TReportThing = { id: string; name: string };

export type TReportValues = Record<"client" | "project" | "person", TReportThing[]> &
  Record<"label" | "state" | "state_group" | "priority" | "health", string[]>;

export type TReportSources = { sources: TReportSource[]; values: TReportValues };

export type TReportSharing = "private" | "people" | "team";

export type TReportEvery = "day" | "week" | "month";

export type TReportFormat = "pdf" | "xlsx" | "csv";

export type TReport = {
  id: string;
  name: string;
  text: string;
  source: TReportSourceKey;
  definition: TReportDefinition;
  /** Changes when what's counted changes */
  version: string;
  project_id: string | null;
  owner_id: string | null;
  owner_name: string;
  sharing: TReportSharing;
  can_edit: boolean;
  last_opened_at: string | null;
  is_unused: boolean;
  /** Only for who can change the report */
  people?: string[];
  schedule?: Pick<TReportSchedule, "every" | "weekday" | "day" | "time" | "state" | "needs_confirming"> | null;
};

export type TReportList = {
  results: TReport[];
  total: number;
  /** Reports that aren't sent anymore because their owner left. Only for admins. */
  stopped?: { report_id: string; name: string; owner_name: string }[];
};

export type TReportPayload = Pick<TReport, "name" | "text" | "definition" | "project_id" | "sharing"> & {
  people: string[];
  copy_of?: string;
};

/** Money is a list, with an amount for each currency and the workspace's own first. Empty: nothing. */
export type TReportCell = string | number | boolean | string[] | TAmount[] | null;

/** The first day for a part of time, an id or a choice for the rest. Null: none. */
export type TReportKey = string | boolean | null;

export type TReportRow = {
  /** 0 is a record, 1 the first split */
  level: number;
  keys: TReportKey[];
  names: (string | null)[];
  values: Record<string, TReportCell>;
  id: string | null;
  url: string | null;
};

export type TReportBar = { key: TReportKey; name: string | null; value: number | null; parts?: TReportBar[] };

/** The bars the server left out, because there were too many. A share can't be added up, so it has no value. */
export type TReportRest = { count: number; value: number | null };

export type TReportDays = { start: string; end: string };

export type TReportCompare = "previous" | "last_year";

/** What a dashboard can ask that a report can't always follow. */
export type TReportIgnored = "period" | "client" | "project" | "person" | "compare";

/** Hidden: this person can't know it, so the rows leave it out */
export type TReportResultColumn = Pick<TReportColumn, "key" | "kind"> & { is_hidden: boolean };

export type TReportResult = {
  period: TReportDays | null;
  groups: string[];
  columns: TReportResultColumn[];
  rows: TReportRow[];
  total: number;
  totals: Record<string, number | TAmount[] | null>;
  /** Not when work can count for more than one row */
  adds_up: boolean;
  scope: { seen: number; all: number };
  chart: {
    total: number | null;
    rows: TReportBar[];
    rest: TReportRest | null;
    /** There are more dates than a chart can draw, so it has no rows */
    is_too_long: boolean;
    /** Amounts in other currencies than the workspace's, which a chart can't draw */
    others?: TAmount[];
  } | null;
  compare: (TReportDays & { total: number | null; rows: TReportBar[] }) | null;
  ignored: TReportIgnored[];
};

export type TReportJob = { job: string };

/** The choices on top of a dashboard. Null in a list is nobody, or work without a client. */
export type TReportPage = {
  period?: TReportPeriod;
  compare?: TReportCompare;
  client?: (string | null)[];
  project?: (string | null)[];
  person?: (string | null)[];
};

/** A saved report, one that isn't saved, or both: a saved one with changes. */
export type TReportQuestion = {
  report_id?: string;
  definition?: TReportDefinition;
  page?: TReportPage;
};

export type TReportRecordKind = "hours" | "work_items" | "projects" | "clients" | "budgets" | "invoices" | "money";

export type TReportRecord = {
  id: string;
  date: string | null;
  work_item: string | null;
  client: string | null;
  project: string | null;
  person: string | null;
  url: string | null;
  value: number;
};

/** A record behind an amount, such as an invoice or an hour that earned something. */
export type TReportAmountRecord = Omit<TAnswerRecord, "value"> & { value: TAmount[] };

export type TReportRecords = {
  kind: TReportRecordKind;
  column: string;
  value: number | TAmount[] | null;
  /** The two numbers behind a share */
  parts: Record<string, number> | null;
  total: number;
  results: (TReportRecord | TReportAmountRecord)[];
  /** Counted, from projects this person isn't on */
  hidden?: { count: number; amount: TAmount[] } | null;
};

export type TReportSchedule = {
  every: TReportEvery;
  /** Monday is 0 */
  weekday: number;
  day: number;
  /** HH:MM, in the workspace's timezone */
  time: string;
  people: string[];
  emails: string[];
  format: TReportFormat;
  skips_empty: boolean;
  state: "on" | "off" | "stopped";
  stop_reason: string;
  owner_name: string;
  next_at: string | null;
  last_sent_at: string | null;
  needs_confirming: boolean;
  timezone: string;
};

export type TReportSchedulePayload = Pick<
  TReportSchedule,
  "every" | "weekday" | "day" | "time" | "people" | "emails" | "format" | "skips_empty"
> & {
  state: "on" | "off";
  /** Set after someone agreed that people outside the team get these numbers */
  confirms_outside?: boolean;
  /** The version of the report they looked at */
  version?: string;
};
