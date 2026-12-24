/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBilling, TBudgetKind, TBudgetPeriod, TEvery, TExtraHours, TRetainerMonth } from "./budget";

/** Where work stands, in the words a client sees. */
export type TClientStatus = "received" | "in_progress" | "needs_review" | "done" | "closed";

export type TRequestQuestionType = "short_text" | "long_text" | "choice" | "date" | "file";

export type TRequestQuestion = {
  id: string;
  label: string;
  type: TRequestQuestionType;
  required: boolean;
  options: string[];
};

/** Text for most questions, file ids for a file question. */
export type TRequestAnswerValue = string | string[];

export type TClientFile = {
  id: string;
  name: string;
  size: number | null;
  url: string;
};

export type TClientLink = {
  title: string;
  url: string;
};

export type TRequestAnswer = TRequestQuestion & {
  value: string | TClientFile[];
};

export type TReviewDecision = "approved" | "changes";

export type TReviewRound = {
  id: string;
  version: number;
  note: string;
  files: TClientFile[];
  links: TClientLink[];
  sent_by: string;
  sent_at: string;
  /** Empty while the client hasn't answered. */
  decision: TReviewDecision | "";
  comment: string;
  decided_by: string;
  decided_at: string | null;
};

// ---------------------------------------------------------------------------
// The client's side
// ---------------------------------------------------------------------------

export type TPortalLook = {
  name: string;
  accent_color: string;
  welcome_message: string;
};

export type TPortalSummary = TPortalLook & {
  logo_url: string | null;
  workspace_name: string;
  workspace_slug: string;
};

export type TPortalRequestType = {
  id: string;
  name: string;
  description: string;
  questions: TRequestQuestion[];
};

export type TPortalCompany = {
  id: string;
  name: string;
  request_types: TPortalRequestType[];
};

/** Why someone can't open a portal. The rest is only there for people of a client who was archived. */
export type TPortalRefusal = {
  detail?: string;
  closed_for?: string;
  workspace_name?: string;
};

export type TPortal = TPortalSummary & {
  is_preview: boolean;
  user: { name: string; email: string; avatar_url: string | null };
  companies: TPortalCompany[];
  file_size_limit: number;
  /** The pages with something in them, such as "documents". */
  sections: string[];
};

export type TPortalInvitation = {
  portal: TPortalSummary;
  company_name: string;
  email: string;
};

export type TPortalItem = {
  id: string;
  key: string;
  name: string;
  status: TClientStatus;
  due_date: string | null;
  request_type: string;
  company_id: string;
  company_name: string;
  requested_by: string;
  created_at: string;
  decline_reason: string;
  can_edit: boolean;
  /** The reader may answer reviews of this company. Always off in a preview. */
  can_answer: boolean;
  /** The project is closed, so the client can only read. */
  is_closed: boolean;
};

export type TPortalComment = {
  id: string;
  html: string;
  author: string;
  avatar_url: string | null;
  is_team: boolean;
  created_at: string;
};

export type TPortalItemDetail = TPortalItem & {
  answers: TRequestAnswer[];
  files: TClientFile[];
  rounds: TReviewRound[];
  comments: TPortalComment[];
  /** The names of the people who can answer reviews. */
  approvers: string[];
  /** Only when a budget shares them */
  planned_minutes?: number | null;
};

export type TPortalFileRow = TClientFile & {
  item_id: string;
  item_key: string;
  item_name: string;
  company_name: string;
  from_team: boolean;
  version: number | null;
  approved: boolean;
  added_at: string;
};

export type TPortalRequestPayload = {
  company_id: string;
  request_type_id: string;
  name: string;
  answers: Record<string, TRequestAnswerValue>;
};

/** Hours of a budget as a client reads them. Costs, plans and hours nobody pays for aren't in it. */
export type TPortalHours = {
  /** Empty when the hours aren't counted down. */
  agreed_minutes: number | null;
  /** From earlier months */
  rolled_minutes: number;
  available_minutes: number | null;
  /** Of what was available. With what's left it adds up to that */
  used_minutes: number;
  left_minutes: number | null;
  /** On lines without a number of hours */
  used_open_minutes: number;
  /** On top of what was available */
  extra_minutes: number;
  /** What happens with the extra hours */
  extra: TExtraHours | null;
};

export type TPortalBudgetLine = {
  name: string;
  billing: TBilling;
  available_minutes?: number | null;
  /** Without the extra ones */
  used_minutes?: number;
  left_minutes?: number | null;
  extra_minutes?: number;
  /** Only for people who handle invoices */
  money?: { agreed: string | null; used?: string; left?: string | null };
};

export type TPortalBudget = {
  id: string;
  name: string;
  company_name: string;
  kind: TBudgetKind;
  every: TEvery | "";
  starts_on: string | null;
  ends_on: string | null;
  is_finished: boolean;
  /** Today. Without `paused_until` it stays that way until the team resumes it */
  is_paused: boolean;
  paused_until: string | null;
  updated_at: string;
  /** The month these numbers are for */
  period: Pick<TBudgetPeriod, "id" | "starts_on" | "ends_on" | "previous_id" | "next_id"> | null;
  hours: TPortalHours | null;
  lines: TPortalBudgetLine[];
  currency?: string;
  /** On top of what was agreed there can be extra hours and expenses. The total also has what lines without a number of
   * hours came to so far */
  money?: { agreed: string | null; extra: string | null; expenses: string | null; total: string | null };
  /** Up to twelve months, the oldest first */
  periods?: Pick<TRetainerMonth, "id" | "starts_on" | "ends_on" | "used_minutes" | "available_minutes">[];
  /** Receipts the team shares. Only for people who handle invoices */
  receipts?: { id: string; date: string; text: string }[];
};

export type TPortalBudgets = { results: TPortalBudget[]; total: number };

export type TPortalTimeRow = {
  id: string;
  date: string;
  line_name: string;
  minutes: number;
  work_item: string | null;
  item_id: string | null;
  person?: string;
  note?: string;
};

export type TPortalBudgetTime = { results: TPortalTimeRow[]; total: number; total_minutes: number };

// ---------------------------------------------------------------------------
// The team's side
// ---------------------------------------------------------------------------

export type TClientContact = {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  joined_at: string | null;
  /** Empty for someone who's only saved. They can't open the portal. */
  invited_at: string | null;
  /** Answers reviews. */
  can_approve: boolean;
  handles_invoices: boolean;
  /** Only for admins, and only between the invitation and joining. */
  token?: string;
};

/** A lead becomes a client when a deal with them is won. */
export type TClientStage = "lead" | "client" | "past";

/** What an admin turns on or off for a person at a client. */
export type TClientContactSwitch = "can_approve" | "handles_invoices";

export type TClientCompany = {
  id: string;
  name: string;
  request_project_id: string | null;
  project_ids: string[];
  /** Work the team adds to a project shows up for the client, when they're the project's only client. */
  shares_new_work: boolean;
  /** The hours this client pays for each month. */
  monthly_hours: number | null;
  /** Only for people who see every amount. */
  hourly_rate?: number | null;
  /** What this client pays in */
  currency: string;
  /** Requests nobody answered yet, in projects the reader works in. */
  new_requests: number;
  contacts: TClientContact[];
  created_at: string;
  /** Their people can't open the portal since then. */
  archived_at: string | null;
  stage: TClientStage;
  website: string;
  phone: string;
  /** Who looks after them */
  owner: { id: string; name: string; avatar_url: string | null } | null;
  /** Only for people who see amounts. */
  note?: string;
};

/** What people who see every amount can change on a client. */
export type TClientDetailsPayload = {
  stage: TClientStage;
  website: string;
  phone: string;
  owner_id: string | null;
  note: string;
};

export type TClientSummary = {
  open_requests: number;
  waiting_reviews: number;
  /** Missing when there's nothing to say */
  left_this_month?: { left_minutes: number; over_minutes: number };
  /** What's still to pay, for each currency. Missing when it's nothing, or for someone who doesn't see invoices */
  unpaid?: { currency: string; amount: string }[];
};

export type TClientCompanyPayload = {
  name: string;
  project_ids: string[];
  request_project_id: string | null;
  shares_new_work: boolean;
  hourly_rate: number | null;
  monthly_hours: number | null;
  currency: string;
};

export type TNewClientPayload = {
  name: string;
  email: string;
  /** Empty: Libertino makes a project for the client. */
  project_id: string | null;
  share_existing: boolean;
};

export type TClientWorkItem = {
  id: string;
  issue_id: string;
  project_id: string;
  key: string;
  name: string;
  status: TClientStatus;
  company_id: string;
  company_name: string;
  is_request: boolean;
  created_at: string;
};

export type TClientRequest = TClientWorkItem & {
  request_type: string;
  requested_by: string;
  answers: TRequestAnswer[];
  is_waiting: boolean;
};

export type TClientItems = {
  /** Requests waiting for an answer. */
  requests: (TClientRequest & { can_answer: boolean })[];
  /** What the client sees. */
  shared: TClientWorkItem[];
  /** The latest work they don't see. */
  hidden: TClientWorkItem[];
  hidden_count: number;
};

export type TRequestType = TPortalRequestType & {
  /** Set when only this project's clients can use it. */
  project_id: string | null;
};

export type TWorkItemClient = {
  /** The clients of the work item's project. */
  companies: { id: string; name: string }[];
  is_shared: boolean;
  item:
    | (TClientRequest & {
        decline_reason: string;
        rounds: TReviewRound[];
        /** Someone at the client joined and can answer reviews. */
        has_approver: boolean;
      })
    | null;
};

export type TReviewPayload = {
  note: string;
  file_ids: string[];
  links: TClientLink[];
};
