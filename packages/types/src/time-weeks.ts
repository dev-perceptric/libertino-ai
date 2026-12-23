/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TApprovalPerson } from "./approvals";
import type { TEntryApproval, TTimeEntry, TTimeEntryPayload, TTimeLock } from "./time-tracking";
import type { TWorkItemLine } from "./budget";

/** Time with or without a work item, for the reader or for someone else. */
export type TNewTimeEntry = TTimeEntryPayload & {
  /** Made in the browser, so asking twice saves it once. */
  id?: string;
  project_id: string;
  issue_id?: string | null;
  /** Left out: the reader. */
  user_id?: string;
};

/** The lines time without a work item can go on. */
export type TProjectLines = {
  /** Where it goes when nobody chooses. */
  picked_id: string | null;
  can_bill: boolean;
  /** Empty without a client, and with two of them until someone picks a line. */
  client_name: string | null;
  lines: (TWorkItemLine["lines"][number] & { client_name: string })[];
};

/** A stopped timer that nobody said the project of yet. */
export type TUnfinishedTime = {
  id: string;
  minutes: number;
  /** YYYY-MM-DD */
  day: string;
  note: string;
  project_id: string | null;
  issue_id: string | null;
  work_item: string | null;
};

export type TTimeChanges = {
  service_id?: string | null;
  issue_id?: string | null;
  is_billable?: boolean;
  /** "worked": as many as each entry has. */
  billable_minutes?: number | "worked";
};

export type TTimeChanged = {
  changed: number;
  /** Without a name or a day when the reader can't see the entry. */
  left_out: { entry_id: string; text: string; name: string; date: string | null }[];
  /** Lines that have more hours on them now than they had room for. */
  over: { line_name: string; minutes: number }[];
};

type TLineName = { id: string; name: string; budget: string } | null;

/** Many entries that were changed at once. */
export type TTimeChange = {
  id: string;
  by: TApprovalPerson | null;
  at: string;
  what: "changed" | "deleted";
  values: {
    line?: TLineName;
    work_item?: { id: string; name: string } | null;
    is_billable?: boolean;
    billable_minutes?: number | "worked";
  };
  count: number;
};

export type TTimeChangeEntry = {
  id: string;
  date: string;
  work_item: string;
  user_name: string;
  /** What it was, and only what's different now. A deleted one has all of it. */
  before: {
    line?: TLineName;
    work_item?: string;
    is_billable?: boolean;
    billable_minutes?: number;
    minutes?: number;
    note?: string;
    project?: string;
  };
};

export type TTimeWeekState = "open" | "sent" | "sent_back" | "approved";

export type TWeekEntry = {
  id: string;
  minutes: number;
  billable_minutes: number;
  is_billable: boolean;
  note: string;
  approval: TEntryApproval;
  sent_back_note: string;
  locked: TTimeLock | null;
  can_edit: boolean;
};

export type TWeekCell = { minutes: number; approval: TEntryApproval; entries: TWeekEntry[] };

/** What a row of the week is about. */
export type TWeekWork = {
  /** `project:work item:line` */
  key: string;
  project_id: string;
  project_name: string;
  issue_id: string | null;
  /** Key and name. Empty without a work item. */
  work_item: string;
  service_id: string | null;
  line_name: string | null;
};

export type TWeekRow = TWeekWork & {
  minutes: number;
  /** False when the reader isn't in its project. */
  can_open: boolean;
  /** By day */
  cells: Record<string, TWeekCell>;
};

export type TWeekDay = {
  date: string;
  minutes: number;
  /** Empty when nobody filled in working hours. */
  room_minutes: number | null;
  holiday: string | null;
  away_minutes: number;
};

export type TTimeWeek = {
  user_id: string;
  first_day: string;
  last_day: string;
  /** The day where this person is. */
  today: string;
  state: TTimeWeekState;
  week_id: string | null;
  asks_approval: boolean;
  can_edit: boolean;
  decided_by: string | null;
  decided_at: string | null;
  sent_at: string | null;
  /** Who looks at it once it's sent. Only for its owner. */
  waits_for: string[];
  total_minutes: number;
  room_minutes: number | null;
  days: TWeekDay[];
  rows: TWeekRow[];
  /** Last week's rows, for a week without time. */
  suggested_rows: TWeekWork[];
  check: { short_days: string[]; timer_is_running: boolean; unfinished: number };
};

export type TSentWeek = { week_id: string; state: TTimeWeekState; sent_at: string | null };

export type TWeekMark =
  | { key: "long_day"; date: string; minutes: number }
  | { key: "no_budget" | "no_note"; count: number };

export type TReviewEntry = Omit<TTimeEntry, "worth"> & {
  project_name: string;
  can_open: boolean;
  /** The line, the work item, the note and whether it's billed can change while it waits. */
  can_fix: boolean;
  marks: string[];
  /** How it was when it was sent back. */
  was: {
    date: string;
    minutes: number;
    billable_minutes: number;
    note: string;
    work_item: string;
    line_name: string | null;
  } | null;
};

/** A week as whoever approves it reads it. */
export type TWeekReview = {
  id: string;
  person: TApprovalPerson;
  first_day: string;
  last_day: string;
  state: TTimeWeekState;
  sent_at: string | null;
  /** Changes along with the hours, so nobody approves what they didn't see. */
  version: string;
  can_decide: boolean;
  can_reopen: boolean;
  total_minutes: number;
  billed_minutes: number;
  /** In percent. Empty without hours. */
  billed_share: number | null;
  room_minutes: number | null;
  marks: TWeekMark[];
  days: (TWeekDay & { entries: TReviewEntry[] })[];
};

export type TSentBackEntry = { entry_id: string; note: string };

export type TApprovedWeeks = { approved: number; left_out: { week_id: string; text: string }[] };

export type TTimeSettings = {
  /** Sunday is 0. */
  week_starts_on: number;
  /** Empty: nobody hears about missing hours. */
  reminder_weekday: number | null;
  /** HH:MM */
  reminder_time: string;
  /** False once someone sent a week. */
  can_change_week_start: boolean;
  timezone: string;
  hours_are_set: boolean;
  approval_is_on: boolean;
};

export type TTimeSettingsPayload = Partial<
  Pick<TTimeSettings, "week_starts_on" | "reminder_weekday" | "reminder_time">
>;
