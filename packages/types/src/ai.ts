/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TProjectHealth } from "./project-overview";

export type TAIFeature = "writing" | "summary" | "updates" | "work_items";

export type TAIProvider = "claude" | "openai" | "google";

/** Everyone on the team gets these. */
export type TAITeamSettings = {
  is_on: boolean;
  features: TAIFeature[];
  left_out_project_ids: string[];
  left_out_client_ids: string[];
  is_admin: false;
};

export type TAIModelKind = "quick" | "strong";

/** Money is text in US dollars, so nothing is lost on the way. */
export type TAIAdminSettings = Omit<TAITeamSettings, "is_admin"> & {
  is_admin: true;
  /** Projects that are left out because their client is */
  left_out_with_client_project_ids: string[];
  provider: TAIProvider | "";
  has_key: boolean;
  key_added_at: string | null;
  uses_server_key: boolean;
  server_provider: TAIProvider | null;
  quick_model: string;
  strong_model: string;
  quick_input_price: string | null;
  quick_output_price: string | null;
  strong_input_price: string | null;
  strong_output_price: string | null;
  monthly_limit: string;
  spent: string;
  /** The first day of this month, by the workspace's clock */
  month: string;
};

export type TAISettings = TAITeamSettings | TAIAdminSettings;

export type TAISettingsPayload = Partial<
  Pick<
    TAIAdminSettings,
    | "is_on"
    | "features"
    | "left_out_project_ids"
    | "left_out_client_ids"
    | "uses_server_key"
    | "quick_model"
    | "strong_model"
    | "quick_input_price"
    | "quick_output_price"
    | "strong_input_price"
    | "strong_output_price"
    | "monthly_limit"
  > & { provider: TAIProvider; api_key: string }
>;

export type TAIModel = { id: string; name: string };

export type TAIErrorCode =
  // Asking something
  | "off"
  | "feature_off"
  | "left_out"
  | "left_out_client"
  | "limit_reached"
  | "empty"
  | "only_kept"
  | "not_shared"
  | "nothing_to_write"
  | "too_long"
  | "refused"
  | "too_fast"
  | "bad_key"
  | "no_key"
  | "no_model"
  | "no_credit"
  | "busy"
  | "unreachable"
  | "too_slow"
  | "unusable"
  // Adding suggested work items
  | "already_added"
  | "client_changed"
  | "person_gone"
  // Settings
  | "invalid"
  | "settings_changed"
  | "not_here"
  | "no_server_key"
  | "key_not_stored"
  | "provider_needed"
  | "key_needed"
  | "models_needed"
  | "prices_needed"
  | "limit_needed"
  | "key_refused"
  | "model_refused";

/** What every AI endpoint answers when it can't help. `error` is the same in English, for a code nobody knows here. */
export type TAIError = {
  error?: string;
  code?: TAIErrorCode;
  field?: string;
  index?: number;
  /** The names that belong in the text */
  provider?: string;
  person?: string;
};

export type TAIUsageRow = {
  person_id: string | null;
  person: string;
  feature: TAIFeature;
  questions: number;
  input_tokens: number;
  output_tokens: number;
  cost: string;
};

export type TAIUsage = {
  month: string;
  months: string[];
  limit: string;
  cost: string;
  questions: number;
  rows: TAIUsageRow[];
};

export type TAIRecordType = "comment" | "work_item" | "page" | "project_update";

/** Someone took over a text AI wrote. */
export type TAIMark = { kind: string; person: string; accepted_at: string };

export type TAIWriteAction = "shorter" | "clearer" | "friendlier" | "fix" | "translate" | "answer_client";

export type TAIWritePlace = "comment" | "description" | "page" | "update" | "proposal";

export type TAIWritePayload = {
  action: TAIWriteAction;
  html: string;
  language?: string;
  place: TAIWritePlace;
  /** Not for a proposal, which has no project */
  project_id?: string;
  proposal_id?: string;
  work_item_id?: string;
};

export type TAIKeptKind = "table" | "image" | "checklist" | "code" | "work_item" | "block";

export type TAIWriteAnswer = {
  id: string;
  html: string;
  /** Numbers, links, names and whole parts that went missing, or that weren't there before */
  changed: { kind: "number" | "link" | "name" | "text" | TAIKeptKind; text: string; is_new: boolean }[];
  kept_as_is: TAIKeptKind[];
};

export type TAISummaryRecord = "work_item" | "project" | "client";

export type TAISummaryPeriod = "last_visit" | "7" | "30" | "90";

export type TAISummarySection = "happened" | "decided" | "open" | "waiting" | "deadline";

export type TAISummary = {
  id: string | null;
  since: string;
  /** What the period turned out to be. It's "30" when nobody knows their last visit. */
  since_is: TAISummaryPeriod;
  is_partial: boolean;
  sections: Record<TAISummarySection, { text: string; sources: string[] }[]>;
  sources: Record<string, { label: string; url: string }>;
};

export type TAIUpdateDraft = {
  id: string;
  text: string;
  company_id: string | null;
  health: TProjectHealth;
  reasons: { text: string; url: string; label: string }[];
};

export type TAISuggestion = {
  name: string;
  text: string;
  assignee: { id: string; name: string } | null;
  person_words: string;
  target_date: string | null;
  date_words: string;
  /** Work that looks like it. It can be done, or a request nobody accepted yet. */
  same_as: { key: string; name: string; url: string; is: "open" | "done" | "waiting" } | null;
};

export type TAISuggestions = {
  id: string;
  client: { id: string; name: string } | null;
  items: TAISuggestion[];
};

export type TAINewWorkItem = { name: string; text: string; assignee_id: string | null; target_date: string | null };
