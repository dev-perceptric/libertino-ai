/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBudget } from "./budget";

export type TProjectHealth = "on_track" | "at_risk" | "off_track";

export type TProjectUpdate = {
  id: string;
  health: TProjectHealth;
  text: string;
  /** The client who can read it in their portal. Empty: only the team can. */
  company_id: string | null;
  author: string;
  author_avatar: string | null;
  created_at: string;
  written_with_ai: boolean;
  can_edit: boolean;
};

export type TProjectUpdatePayload = Pick<TProjectUpdate, "health" | "text" | "company_id">;

export type TProjectAttentionItem = {
  issue_id: string;
  key: string;
  name: string;
  kind: "waiting" | "late" | "due";
  due_date: string | null;
  /** When the client got it, for work that waits for them. */
  sent_at: string | null;
  round_id: string | null;
  can_remind: boolean;
  /** The client got a reminder less than a day ago. */
  is_reminded: boolean;
};

export type TProjectOverview = {
  counts: { todo: number; started: number; waiting: number; done: number };
  clients: { id: string; name: string }[];
  waiting: { count: number; since: string | null };
  /** The most urgent first. `attention_count` counts all of it. */
  attention: TProjectAttentionItem[];
  attention_count: number;
  /** Empty while Time is turned off. */
  time: {
    minutes: number;
    /** All the client's projects together. Empty without monthly hours, or when the reader sees only a part. */
    client: { minutes: number; monthly_hours: number } | null;
  } | null;
  updates: TProjectUpdate[];
  /** The active ones */
  budgets: TBudget[];
};

/** What a client reads in their portal. */
export type TPortalUpdate = {
  id: string;
  project_name: string;
  health: TProjectHealth;
  text: string;
  author: string;
  created_at: string;
  /** The project is closed. */
  is_closed: boolean;
};
