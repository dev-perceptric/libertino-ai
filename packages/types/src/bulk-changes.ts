/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssuePriorities } from "./issues";

export const BULK_SKIP_REASONS = [
  "no_access",
  "gone",
  "archived",
  "in_intake",
  "no_dates",
  "wrong_dates",
  "client_not_on_project",
  "pick_client",
  "client_reviewed",
  "client_request",
  "client_commented",
  "client_elsewhere",
  "hours_elsewhere",
  "wrong_line",
  "unchanged",
] as const;

/** Why a work item stayed as it was. */
export type TSkipReason = (typeof BULK_SKIP_REASONS)[number];

export type TBulkPicks = {
  ids: string[];
  /** `replace` without ids takes everything off. */
  mode: "add" | "replace";
};

/** Only what changes. Null clears a date or the cycle. */
export type TBulkValues = {
  state_id?: string;
  priority?: TIssuePriorities;
  /** YYYY-MM-DD */
  start_date?: string | null;
  /** YYYY-MM-DD */
  target_date?: string | null;
  people?: TBulkPicks;
  labels?: TBulkPicks;
  modules?: TBulkPicks;
  cycle_id?: string | null;
  client?: { is_shared: boolean; company_id: string | null };
  /** A budget line, or null to take it away. */
  service_id?: string | null;
};

export type TMoveDatesPart = "both" | "due";

export type TBulkChangeInput =
  | { kind: "set"; values: TBulkValues }
  | { kind: "move_dates"; days: number; part: TMoveDatesPart }
  | {
      kind: "move" | "copy";
      project_id: string;
      /** For work items whose state has no match in the project. */
      state_id?: string;
    };

export type TSkippedWorkItems = {
  reason: TSkipReason;
  count: number;
  /** The first 20. Empty for work items the person can't see. */
  items: { id: string; key: string; name: string }[];
};

export type TBulkChangeState = "waiting" | "running" | "done" | "failed" | "undoing" | "undone";

export type TBulkChange = {
  id: string;
  kind: TBulkChangeInput["kind"];
  state: TBulkChangeState;
  total: number;
  changed: number;
  /** Work items an undo left alone, because someone changed them since. */
  kept: number;
  error: string;
  undo_seconds_left: number;
  skipped: TSkippedWorkItems[];
};

export type TMovedDates = {
  id: string;
  key: string;
  name: string;
  start_date: string | null;
  target_date: string | null;
  new_start_date: string | null;
  new_target_date: string | null;
};

export type TNamedCount = { name: string; count: number };

/** What stays in the old project. */
export type TLeftBehind = {
  labels: TNamedCount[];
  people: TNamedCount[];
  relations: number;
  parents: number;
  sub_items: number;
  cycles: number;
  modules: number;
  estimates: number;
};

export type TBulkPreview = {
  total: number;
  will_change: number;
  skipped: TSkippedWorkItems[];
  /** Moving dates: the first 200. */
  items?: TMovedDates[];
  /** Moving or copying to a project */
  needs_state?: boolean;
  states_without_match?: TNamedCount[];
  left_behind?: TLeftBehind;
  /** The client who sees them there, because they see all new work. */
  shown_to?: TNamedCount | null;
};
