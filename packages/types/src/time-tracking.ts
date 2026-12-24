/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** An amount as text, with the cents of its currency. */
export type TAmount = {
  currency: string;
  amount: string;
};

export type TTimer = {
  /** Empty while nobody said what it's for. */
  issue_id: string | null;
  project_id: string | null;
  project_name: string | null;
  key: string | null;
  name: string | null;
  /** Without a client there is nobody to bill. */
  client_name: string | null;
  note: string;
  /** Up to the moment the server answered. */
  seconds: number;
  /** Without the stretch since `running_since` */
  seconds_before: number;
  running_since: string | null;
  is_running: boolean;
  started_at: string;
};

/** What a timer is for. All of it can be filled in later. */
export type TTimerWork = { project_id?: string | null; issue_id?: string | null; note?: string };

/** What starting a timer did with the one before it. */
export type TStartedTimer = {
  timer: TTimer;
  saved_without_line_minutes?: number;
  /** The line that was full, and the minutes that did fit */
  full_line?: { name: string; minutes: number } | null;
  /** The one before had no project, so it waits under To finish. */
  is_to_finish?: boolean;
};

/** A line that's used up. */
export type TUsedUpConflict = {
  code: "used_up";
  error: string;
  /** Time can still go on it, after a yes. */
  can_go_on: boolean;
  line_name: string;
  left_minutes: number;
};

/** "open": nobody asked for a yes yet. */
export type TEntryApproval = "open" | "waiting" | "approved" | "sent_back";

/** Why the hours stay as they are, and what would change that. */
export type TTimeLock = {
  reason: string;
  /** Why, and what the reader can do about it. In English, for locks without keys. */
  text: string;
  opens: string;
  text_key: string;
  opens_key: string;
  /** What the keys fill in. Days as YYYY-MM-DD. */
  params: {
    name?: string;
    date?: string;
    /** Of an invoice, for people who see the money */
    number?: string;
    invoice_id?: string;
    first?: string;
    last?: string;
    every?: "week" | "month" | "quarter" | "year";
  };
};

export type TTimeEntryPayload = {
  minutes: number;
  /** YYYY-MM-DD */
  date: string;
  note: string;
  is_billable: boolean;
  /** Left out: the same as the hours worked. Changing it takes access to money or an admin of the project. */
  billable_minutes?: number;
  /** The line of a budget. Left out: Libertino picks one. Empty: none. */
  service_id?: string | null;
  /** They saw that the line is used up. */
  is_confirmed?: boolean;
  /** What doesn't fit on the line is saved without one. */
  split?: boolean;
};

export type TTimeEntry = Required<Omit<TTimeEntryPayload, "is_confirmed" | "split">> & {
  id: string;
  line_name: string | null;
  budget_id: string | null;
  budget_name: string | null;
  /** Empty when the work item was deleted. Its time stays. */
  issue_id: string | null;
  /** Empty when `is_hidden` */
  project_id: string | null;
  /** The reader isn't in its project, so what it was for is left out. */
  is_hidden: boolean;
  /** What the client is billed. Nothing without a client, or for work that's included in a budget. */
  billed_minutes: number;
  /** Key and name. Empty without a work item. */
  work_item: string;
  client_id: string | null;
  user_id: string;
  user_name: string;
  user_avatar: string | null;
  approval: TEntryApproval;
  /** What has to change. Only for people who can edit it. */
  sent_back_note: string;
  /** Who logged it, when that was someone else. */
  added_by: string | null;
  locked: TTimeLock | null;
  can_edit: boolean;
  /** This person can bill other hours than were worked. */
  can_bill: boolean;
  /** Only for people who see amounts. Empty when nobody pays for it. */
  worth?: TAmount | null;
};

export type TWorkItemTime = {
  client_name: string | null;
  minutes: number;
  entries: TTimeEntry[];
};

export type TTimeReportRow = {
  client_id: string | null;
  project_id: string;
  user_id: string;
  minutes: number;
  billable_minutes: number;
  /** Only for people who see amounts, one for each currency. */
  worth?: TAmount[];
};

export type TTimeReport = {
  /** Hours need a yes in this workspace. */
  asks_approval: boolean;
  rows: TTimeReportRow[];
  /** `monthly_hours` is empty for someone who can't see all of the client's work. */
  clients: { id: string; name: string; monthly_hours: number | null; currency: string }[];
  people: { id: string; name: string; avatar_url: string | null }[];
  projects: { id: string; name: string }[];
};

export type TTimeReportParams = {
  /** YYYY-MM-DD, both days included */
  start: string;
  end: string;
  /** The reader's own day. What a fixed price has earned depends on it. */
  today: string;
};
