/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TApprovalPerson } from "./approvals";
import type { TBudgetKind } from "./budget";
import type { TPortalBudgetLine } from "./client-portal";
import type { TPortalInvoiceRow } from "./invoice";

type TPersonRef = Pick<TApprovalPerson, "id" | "name">;

export type TClientReportState = "draft" | "published";

export type TClientReportPartKey = "done" | "coming" | "milestones" | "reviews" | "hours" | "invoices";

export type TClientReportRow = {
  id: string;
  client_id: string;
  client_name: string;
  first_day: string;
  last_day: string;
  version: number;
  state: TClientReportState;
  /** Otherwise it's about the budgets of whoever made it */
  is_whole_client: boolean;
  /** The app made this draft at the start of the month */
  is_by_itself: boolean;
  owner: TPersonRef | null;
  /** The id of the next version */
  replaced_by: string | null;
  published_at: string | null;
  published_by: TPersonRef | null;
  created_at: string;
};

export type TClientReportList = {
  results: TClientReportRow[];
  total: number;
  /** The clients this person can make a report for */
  can_make: { client_id: string; name: string; is_whole_client: boolean }[];
};

/** Only drafts say what's hidden. The client's copy leaves it out. */
type TCanHide = { is_hidden?: boolean };

export type TClientReportItem = TCanHide & {
  id: string;
  name: string;
  date: string | null;
  project?: string;
  status?: "in_progress" | "received";
  is_done?: boolean;
};

export type TClientReportLine = Omit<TPortalBudgetLine, "money"> & {
  /** Up to the last day of the report. `used_minutes` is only the days in it. */
  used_so_far_minutes?: number;
  /** Only in the copy for people who handle invoices. `invoiced` is there once a fixed price was. */
  money?: NonNullable<TPortalBudgetLine["money"]> & { invoiced?: string };
};

export type TClientReportBudget = TCanHide & {
  id: string;
  name: string;
  kind: TBudgetKind;
  /** The month of a retainer */
  first: string | null;
  last: string | null;
  currency?: string;
  lines: TClientReportLine[];
};

export type TClientReportInvoice = TCanHide &
  Pick<TPortalInvoiceRow, "id" | "kind" | "number" | "date" | "currency" | "total"> &
  Partial<
    Pick<TPortalInvoiceRow, "due_date" | "still_to_pay" | "on_its_way" | "is_on_hold" | "state" | "corrects_number">
  >;

type TWorkPart = { key: "done" | "coming" | "milestones" | "reviews"; items: TClientReportItem[]; more?: number };
type THoursPart = { key: "hours"; budgets: TClientReportBudget[] };
type TInvoicesPart = { key: "invoices"; items: TClientReportInvoice[]; more?: number };

export type TClientReportPart = TCanHide & (TWorkPart | THoursPart | TInvoicesPart);

export type TClientReportContent = {
  agency: string;
  client: string;
  first_day: string;
  last_day: string;
  text: string;
  /** Without the ones that have nothing in them */
  parts: TClientReportPart[];
};

export type TClientReportPartChoice = { key: TClientReportPartKey; is_hidden: boolean };

export type TClientReport = TClientReportRow & {
  /** One higher after every change. Send it along, so nobody overwrites what someone else just wrote. */
  edit: number;
  text: string;
  parts: TClientReportPartChoice[];
  /** What's left out, as "part:id" */
  hidden: string[];
  content: TClientReportContent;
  /** Says what someone read before they publish it */
  seen: string;
  waiting_minutes: number;
  replaces: string | null;
  readers: { name: string; sees_amounts: boolean }[];
  has_pdf: boolean;
};

export type TClientReportChange = Partial<Pick<TClientReport, "text" | "parts" | "hidden">>;

export type TClientReportCopy = "full" | "plain";

export type TClientReportSettings = {
  makes_drafts: boolean;
  person_id: string | null;
  /** Who can hear about it */
  people: TApprovalPerson[];
};

export type TPortalReportRow = {
  id: string;
  company_name: string;
  first_day: string;
  last_day: string;
  version: number;
  published_at: string;
  published_by: string;
};

export type TPortalReport = Pick<TPortalReportRow, "id" | "version" | "published_at" | "published_by"> & {
  newer_id: string | null;
  /** The file is made right after publishing */
  has_pdf: boolean;
  content: TClientReportContent;
};
