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

/** Why a budget needs a look. */
export type TBudgetAttention = "over" | "nearly" | "past_end" | "";

export type TBilling = "hours" | "fixed" | "cost" | "not_billed";

export type TPriceUnit = "hour" | "day" | "piece";

/** One price for one job, or the same agreement every month. */
export type TBudgetKind = "one_off" | "retainer";

/** How often a retainer starts over. */
export type TEvery = "week" | "month" | "quarter" | "year";

/** What happens with new time once a line is used up. */
export type TWhenUsedUp = "tell" | "ask" | "stop";

export type TUnusedHours = "end" | "roll_over" | "roll_over_for";

export type TExtraHours = "given_away" | "billed" | "from_next";

export type TClientSees = "nothing" | "hours" | "money";

/** A retainer counts in months. They can also be weeks, quarters or years, see `every`. */
export type TRetainerMonthState = "open" | "closed";

/** The month of a retainer that the numbers are for. */
export type TBudgetPeriod = {
  id: string;
  /** YYYY-MM-DD, both days included */
  starts_on: string;
  ends_on: string;
  state: TRetainerMonthState;
  /** The reader's today is in it. */
  is_current: boolean;
  previous_id: string | null;
  next_id: string | null;
  /** What was agreed for this month, without hours from other months */
  own_minutes: number;
  /** From earlier months. Below zero when they were taken before */
  rolled_minutes: number;
  /** Over what was available */
  extra_minutes: number;
  /** What the client pays for this month, and for the extra hours on top */
  fee?: string;
  extra?: string;
};

/** One bar in the chart of a retainer. */
export type TRetainerMonth = Pick<TBudgetPeriod, "id" | "starts_on" | "ends_on" | "state" | "extra_minutes"> & {
  used_minutes: number;
  available_minutes: number | null;
};

export type TBudgetHours = {
  worked_minutes: number;
  used_minutes: number;
  /** Empty without a number of hours to plan for. */
  planned_minutes: number | null;
  left_minutes: number | null;
  /** Used, and not approved yet. Nothing in a workspace that doesn't approve hours. */
  waiting_minutes: number;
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
    finished_on?: string | null;
    owner_id: string | null;
    owner_name: string | null;
    attention: TBudgetAttention;
    can_edit: boolean;
    kind: TBudgetKind;
    /** Empty for a one-off budget */
    every: TEvery | "";
    paused_from: string | null;
    /** Empty while it's paused until someone resumes it. */
    paused_until: string | null;
    /** Empty for a one-off budget, and before the first month is open. */
    period: TBudgetPeriod | null;
    /** What's used in two parts: of the planned hours or the total, and on lines that have none */
    used_of_planned_minutes: number;
    used_open_minutes: number;
    /** On lines that are used up, on top of the planned hours. It never comes off what's left on other lines */
    over_minutes: number;
    /** Work that isn't billed. The client doesn't read about it, so it isn't in the planned hours */
    included_minutes: number | null;
    included_left_minutes: number | null;
    used_of_total?: string;
    used_open?: string;
    po_number?: string;
    note?: string;
    /** It was finished without invoicing the rest, and why. */
    nothing_more_on?: string | null;
    nothing_more_note?: string;
    /** Only in the list, and only when someone who sees all money asks for it. Margin is in percent. */
    cost?: string;
    profit?: string | null;
    margin?: string | null;
    other_costs?: { currency: string; amount: string }[];
    /** How many people have no cost set, so their time counts as zero */
    people_without_cost?: number;
  } & Partial<TBudgetSettings>;

/** Only there for people who can change the budget. */
export type TBudgetSettings = {
  closes_after_days: number;
  is_first_by_day: boolean;
  /** Percent of the planned hours */
  warn_first: number;
  warn_second: number;
  client_sees: TClientSees;
  client_sees_names: boolean;
  client_sees_notes: boolean;
  tells_client: boolean;
  client_sees_planned_hours: boolean;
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
    /** Hours past the ceiling that aren't billed or given away yet. Only with invoices turned on. */
    over_minutes?: number;
    /** What its work items plan on top of what was sold */
    over_sold_minutes?: number;
    price?: string | null;
    /** What an hours line without a price of its own counts with: the client's rate */
    client_price?: string | null;
    /** Percent */
    discount?: string;
    when_used_up: TWhenUsedUp;
    /** The rest is only there in a retainer. */
    unused?: TUnusedHours;
    /** How many months unused hours last */
    unused_lasts?: number | null;
    extra?: TExtraHours;
    /** Empty when the line isn't in the month that's shown. */
    month?: TLineMonth | null;
    upcoming?: TUpcomingTerms | null;
  };

/** Where the hours of a line come from in one month. */
export type TLineMonth = Pick<TBudgetPeriod, "own_minutes" | "rolled_minutes" | "extra_minutes" | "fee" | "extra"> & {
  /** The hours carried here, by the month they come from */
  sources: { starts_on: string | null; minutes: number }[];
  /** Set by hand. It replaces what was worked out. */
  correction: { minutes: number; by: string | null; at: string; note?: string } | null;
  worked_out_minutes: number;
};

/** What a line changes to in a later month. */
export type TUpcomingTerms = {
  starts_on: string;
  quantity: string | null;
  unused: TUnusedHours;
  unused_lasts: number | null;
  extra: TExtraHours;
  price?: string | null;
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
  /** Up to twelve months, the oldest first, and the ones that were opened early */
  periods: TRetainerMonth[];
  can_open_next: boolean;
  /** What went out on invoices, waits on drafts, and is still to come. Only with money, and with invoices turned on. */
  invoiced?: string;
  on_drafts?: string;
  to_invoice?: string;
  /** Billed expenses that aren't on a line */
  off_lines?: { used: string } | null;
};

/** What has to be looked at before a budget is finished. */
export type TOpenThing = {
  key: string;
  text_key: string;
  /** It can't be finished before this is done. */
  blocks: boolean;
  can_resolve: boolean;
  count: number;
  amount: string | null;
  url: string | null;
  items: { label: string; url: string | null }[];
};

export type TFinishCheck = {
  /** YYYY-MM-DD */
  on: string;
  can_finish: boolean;
  /** What's earned on that day because the budget is done */
  rest: string;
  can_stop_invoicing: boolean;
  /** What the budget comes to when nothing more is invoiced. Only when it knows about invoices */
  total_without_more?: string;
  open: TOpenThing[];
};

export type TFinishPayload = {
  on?: string;
  nothing_more?: boolean;
  note?: string;
  remove_bookings?: boolean | null;
};

export type TFinishedBudgets = {
  finished: { id: string; name: string }[];
  /** Something that's still open says how many there are. */
  refused: { id: string; name?: string; reasons: { text_key: string; count?: number }[] }[];
};

/** What goes along when a line moves to another budget. */
export type TMovePreview = {
  entries: number;
  minutes: number;
  expenses: number;
  outside_dates: number;
  unlinked_work_items: number;
  /** From today on, when the other budget is for another project */
  bookings: number;
  /** Who joins that project, because they're booked on this line */
  people_added: { id: string; name: string }[];
  /** People who join too, and whose bookings this person can't open */
  others_added: number;
};

export type TMoveEntriesPayload = { service_id: string; entry_ids: string[]; expense_ids: string[] };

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
  paused_from?: string | null;
  paused_until?: string | null;
  /** Yes to another price for hours that were worked already */
  is_confirmed?: boolean;
} & Partial<TBudgetSettings>;

export type TNewBudgetPayload = TBudgetPayload & {
  kind?: TBudgetKind;
  every?: TEvery;
  /** The budget takes the place of the monthly hours on the client. */
  from_monthly_hours?: boolean;
  lines: TBudgetLinePayload[];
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
  when_used_up?: TWhenUsedUp;
  unused?: TUnusedHours;
  unused_lasts?: number | null;
  extra?: TExtraHours;
};

/** In a retainer: which month a change starts in. */
export type TAppliesFrom = "next" | "current";

/** Why a line wasn't saved yet. */
export type TBudgetLineConflict =
  | { code: "changed"; error: string; changed_by: string; budget: TBudgetDetail }
  | { code: "price_change"; error: string; minutes: number; before: string; after: string };

/** Another rate or another client changes what these budgets come to. Someone has to say yes first. */
export type TRepricingConflict = {
  code: "price_change";
  error: string;
  budgets: {
    id: string;
    name: string;
    number: string;
    minutes: number;
    currency: string;
    before: string;
    after: string;
  }[];
};

/** What a first month that starts halfway comes to. */
export type TFirstMonth = {
  starts_on: string;
  ends_on: string;
  is_partial: boolean;
  days: number;
  of_days: number;
  full: { quantity: string; amount: string };
  by_day: { quantity: string; amount: string };
};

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
    /** In a retainer: of the month with this date in it */
    left_minutes: number | null;
    when_used_up: TWhenUsedUp;
    /** The client reads what's in the note. */
    shares_notes: boolean;
    period: { starts_on: string; ends_on: string; every: TEvery } | null;
  }[];
};
