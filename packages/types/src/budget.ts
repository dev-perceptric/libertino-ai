/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TTimeEntry } from "./time-tracking";

/** Whose amounts a member sees. Admins always see everything. */
export type TMoneyAccess = "none" | "own" | "all";

/** The budget of an open or lost deal is proposed, and only shows on its deal. */
export type TBudgetState = "proposed" | "active" | "finished";

/** One price for one job, or the same agreement every month. */
export type TBudgetKind = "one_off" | "retainer";

/** Why a budget needs a look. */
export type TBudgetAttention = "over" | "nearly" | "past_end" | "";

export type TBilling = "hours" | "fixed" | "cost" | "not_billed";

export type TPriceUnit = "hour" | "day" | "piece";

export type TBudgetHours = {
  worked_minutes: number;
  used_minutes: number;
  /** Empty without a number of hours to plan for. */
  planned_minutes: number | null;
  left_minutes: number | null;
};

/** Text with the cents of the currency. All of it is missing for someone who can't see amounts. */
export type TBudgetMoney = {
  total: string | null;
  used: string;
  earned: string;
  left: string | null;
};

export type TBudget = TBudgetHours &
  Partial<TBudgetMoney> & {
    id: string;
    /** Counts up in the workspace */
    /** Such as BUD-0042 */
    number: string;
    name: string;
    state: TBudgetState;
    kind: TBudgetKind;
    /** The deal it was sold in */
    deal: { id: string; name: string } | null;
    client_id: string;
    client_name: string;
    /** Empty for work that isn't in a project. */
    project_id: string | null;
    project_name: string | null;
    currency: string;
    /** YYYY-MM-DD, both days included */
    starts_on: string | null;
    ends_on: string | null;
    owner_id: string | null;
    owner_name: string | null;
    attention: TBudgetAttention;
    can_edit: boolean;
    /** What's used in two parts: of the planned hours or the total, and on lines that have none */
    used_of_planned_minutes: number;
    used_open_minutes: number;
    used_of_total?: string;
    used_open?: string;
    po_number?: string;
    note?: string;
  };

export type TBudgetSection = {
  id: string;
  name: string;
  text: string;
};

export type TBudgetLine = TBudgetHours &
  Partial<TBudgetMoney> & {
    id: string;
    section_id: string | null;
    name: string;
    text: string;
    kind_id: string | null;
    billing: TBilling;
    /** Billing stops at the total, and work can go on. */
    has_ceiling: boolean;
    /** Empty: as many hours as it takes */
    quantity: string | null;
    unit: TPriceUnit;
    /** Nobody can add time to a closed line. */
    is_closed: boolean;
    version: number;
    /** Hours past the ceiling, which nobody pays for */
    given_away_minutes: number;
    price?: string | null;
    /** What an hours line without a price of its own counts with: the client's rate */
    client_price?: string | null;
    /** Percent */
    discount?: string;
  };

export type TBudgetDetail = TBudget & {
  sections: TBudgetSection[];
  lines: TBudgetLine[];
  /** Hours used per week, the oldest first */
  weeks: { start: string; minutes: number }[];
  /** An even share of the planned hours for each week */
  pace_minutes: number | null;
  runs_out_on: string | null;
  /** Time in the project that isn't on a budget */
  unplaced_minutes: number;
  /** Put that time on a line. For people who can change the budget and work in the project. */
  can_place_time: boolean;
  /** Time in its project lands here without anybody picking a line. */
  gets_time_by_itself: boolean;
  /** Give it to someone else */
  can_set_owner: boolean;
};

export type TBudgetPayload = {
  name: string;
  client_id?: string;
  project_id?: string | null;
  currency?: string;
  starts_on?: string | null;
  ends_on?: string | null;
  owner_id?: string | null;
  po_number?: string;
  note?: string;
  state?: TBudgetState;
};

export type TBudgetLinePayload = {
  name: string;
  text?: string;
  section_id?: string | null;
  kind_id?: string | null;
  billing?: TBilling;
  has_ceiling?: boolean;
  quantity?: string | null;
  unit?: TPriceUnit;
  price?: string | null;
  discount?: string;
  planned_minutes?: number | null;
  is_closed?: boolean;
};

/** Why a line wasn't saved yet. */
export type TBudgetLineConflict =
  | { code: "changed"; error: string; changed_by: string; budget: TBudgetDetail }
  | { code: "price_change"; error: string; minutes: number; before: string; after: string };

export type TBudgetTime = { total: number; entries: TTimeEntry[] };

export type TLineSuggestion = {
  name: string;
  kind_id: string | null;
  unit: TPriceUnit;
  price: string | null;
};

export type TKindOfWork = {
  id: string;
  name: string;
  is_archived: boolean;
  /** For an hour, in the currency of the workspace */
  price?: string | null;
};

export type TKindsOfWork = { can_edit: boolean; kinds: TKindOfWork[] };

export type TRateLine = {
  id: string;
  name: string;
  kind_id: string | null;
  unit: TPriceUnit;
  price: string;
};

export type TRateCard = {
  /** Empty for the card of the workspace. */
  client_id: string | null;
  client_name: string | null;
  currency: string;
  hourly_rate: string | null;
  lines: TRateLine[];
};

/** The line of a work item, and the ones to choose from. */
export type TWorkItemLine = {
  line: { id: string; name: string; budget_name: string; is_inherited: boolean } | null;
  /** The line new time would land on */
  picked_id: string | null;
  /** Bill other hours than the ones that were worked */
  can_bill: boolean;
  lines: {
    id: string;
    name: string;
    budget_id: string;
    budget_name: string;
    budget_number: string;
    left_minutes: number | null;
  }[];
};
