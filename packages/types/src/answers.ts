/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TReportDays, TReportDefinition, TReportPeriodKey } from "./reports";
import type { TAmount } from "./time-tracking";

export type TAnswerKey =
  | "profit"
  | "client_profit"
  | "budgets"
  | "ready"
  | "owes"
  | "longer"
  | "client_hours"
  | "client_work"
  | "workload"
  | "billed"
  | "missing"
  | "own_time";

export type TAnswerGroup = "money" | "clients" | "team";

/** A question on the reports page. Only the ones this person can open are sent. */
export type TAnswerQuestion = {
  key: TAnswerKey;
  group: TAnswerGroup;
  needs_client: boolean;
  /** The rest is about today */
  has_period: boolean;
};

/** What a question is asked with. Without a period it takes its own. */
export type TAnswerParams = {
  period?: TReportPeriodKey;
  start?: string;
  end?: string;
  client?: string;
};

/** Numbers are minutes or counts, days are YYYY-MM-DD, and a sum has one amount for each currency. */
export type TAnswerText = { key: string; params: Record<string, string | number | string[] | TAmount | TAmount[]> };

export type TAnswerNote = TAnswerText & { url: string | null };

export type TAnswerColumnKind = "text" | "minutes" | "number" | "percent" | "date" | "money" | "code";

export type TAnswerColumn = {
  key: string;
  kind: TAnswerColumnKind;
  /** Its numbers open a list of what they're made of */
  has_records: boolean;
};

/** Missing for what someone can't see, or what isn't known. */
export type TAnswerCell = string | number | TAmount | null | undefined;

export type TAnswerRow = {
  key: string;
  url: string | null;
  flag: string | null;
  cells: Record<string, TAnswerCell>;
};

export type TAnswerChart = {
  /** Columns are what was earned and what it cost, for each month */
  kind: "bars" | "columns";
  unit: "minutes" | "money" | "percent";
  currency: string | null;
  series: { key: string; points: { key: string; name: string | null; value: number | string }[] }[];
  /** Of amounts: the totals in other currencies, which have no bar */
  others: TAmount[];
};

type TAnswerThing = { id: string; name: string; project: string | null; url: string | null };

export type TAnswer = {
  key: TAnswerKey;
  period: TReportDays | null;
  is_now: boolean;
  scope: { seen: number; all: number };
  sentence: TAnswerText;
  notes: TAnswerNote[];
  chart: TAnswerChart | null;
  columns: TAnswerColumn[];
  rows: TAnswerRow[];
  /** One for each currency, or one without amounts */
  totals: Record<string, TAnswerCell>[];
  actions: { key: string; url: string }[];
  /** What a report starts with that shows the same. Null when no report can. */
  builder: Partial<TReportDefinition> | null;
  /** Of unpaid invoices, by how late they are */
  ages?: ({ currency: string } & Record<"not_late" | "up_to_30" | "31_to_60" | "more_than_60", string>)[];
  /** Of what was done for a client */
  reviews?: TAnswerThing[];
  milestones?: (TAnswerThing & { date?: string; is_done?: boolean })[];
};

/** Of a question that's about one client, before someone picked one. */
export type TAnswerClients = { key: TAnswerKey; needs_client: true; clients: { id: string; name: string }[] };

export type TAnswerRecord = {
  id: string;
  name?: string | null;
  client?: string | null;
  url?: string | null;
  value: number | TAmount;
  minutes?: number | null;
  date?: string | null;
  // Time
  work_item?: string | null;
  project?: string | null;
  person?: string | null;
  // Earned
  source?: "time" | "fee" | "invoice" | "rest" | "expense" | "finish" | "spent" | "people";
  /** The last day of a fee */
  last?: string;
  line?: string;
  budget?: string;
  // An invoice
  due?: string | null;
  days_late?: number;
};

export type TAnswerRecords = {
  kind: "hours" | "budgets" | "invoices" | "deals" | "money";
  column: string;
  /** Null: there's more than one currency in it */
  value: number | TAmount | null;
  total: number;
  /** Counted, from projects this person isn't on */
  hidden: { count: number; minutes?: number; amount?: TAmount } | null;
  results: TAnswerRecord[];
};
