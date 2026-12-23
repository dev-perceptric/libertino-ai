/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TTimeOffPreset = "holiday" | "sick" | "unpaid" | "elsewhere";

export type TTimeOffColor = "green" | "blue" | "purple" | "pink" | "orange" | "yellow" | "red" | "gray";

export type TTimeOffIcon =
  | "globe"
  | "callout"
  | "calendar"
  | "home"
  | "gift"
  | "moon"
  | "book_closed"
  | "briefs"
  | "rocket"
  | "star";

export type TTimeOffUnit = "days" | "hours";

/** What a kind is called. The four from the start have no name until an admin gives them one. */
export type TTimeOffKindName = { preset: TTimeOffPreset | ""; name: string };

export type TTimeOffKind = TTimeOffKindName & {
  id: string;
  color: TTimeOffColor;
  icon: TTimeOffIcon;
  /** "remote" is working somewhere else. It changes nothing about someone's hours. */
  type: "away" | "remote";
  unit: TTimeOffUnit;
};

/** A kind with its rules. Only admins get these. */
export type TTimeOffKindSettings = TTimeOffKind & {
  is_paid: boolean;
  has_limit: boolean;
  per_year: number | null;
  /** Another number that starts later. */
  next_per_year: number | null;
  next_from: string | null;
  carry_limit: number;
  /** A month and day such as "03-31". Empty: carried days don't end. */
  carry_until: string;
  needs_approval: boolean;
  is_private: boolean;
  is_archived: boolean;
  is_used: boolean;
};

export type TTimeOffKindPayload = Partial<
  Pick<
    TTimeOffKindSettings,
    | "name"
    | "color"
    | "icon"
    | "type"
    | "unit"
    | "is_paid"
    | "has_limit"
    | "per_year"
    | "carry_limit"
    | "carry_until"
    | "needs_approval"
    | "is_private"
    | "is_archived"
  >
> & {
  /** Needed with another number of days per year. */
  from?: "this_year" | "next_year";
};

export type TTimeOffPerson = { id: string; name: string; avatar_url: string | null };

export type TTimeOffState = "waiting" | "approved" | "sent_back" | "withdrawn" | "cancelled";

export type TTimeOffDays = {
  first_day: string;
  /** Empty while someone is off sick without an end. */
  last_day: string | null;
  first_is_half: boolean;
  last_is_half: boolean;
};

export type TTimeOffRequest = TTimeOffDays & {
  id: string;
  person: TTimeOffPerson;
  kind: TTimeOffKind;
  /** For kinds in hours that take a part of one day. */
  minutes: number | null;
  /** In the unit of the kind. */
  amount: number;
  state: TTimeOffState;
  approved_as: "" | "answer" | "alone" | "no_need" | "added" | "sick";
  asked_at: string;
  /** The first day was over when they asked. */
  asked_afterwards: boolean;
  added_by: string | null;
  note: string;
  file: { name: string; size: number } | null;
  answer: { by: string | null; at: string; note: string } | null;
  waits_for: string[];
  can: { change: boolean; withdraw: boolean; cancel: boolean; decide: boolean; add_file: boolean };
};

export type TTimeOffPage = {
  total: number;
  /** Whether the reader says yes or no for anyone. */
  is_decider: boolean;
  results: TTimeOffRequest[];
};

/** What a request does to one year of days. */
export type TTimeOffYear = { first_day: string; last_day: string; amount: number; left_after: number; over: number };

export type TTimeOffWork = {
  items: { id: string; project_id: string; key: string; name: string; due: string; lead: string | null }[];
  /** In projects the reader can't open. */
  hidden: number;
};

/** What someone is planned on while they're away. */
export type TTimeOffBooked = {
  items: {
    id: string;
    project: { id: string; name: string };
    first_day: string;
    last_day: string;
    is_firm: boolean;
  }[];
  /** There's more, in projects the reader can't know about. */
  hidden: boolean;
};

export type TTimeOffAwayToo = { person: TTimeOffPerson; first_day: string; last_day: string };

export type TTimeOffRequestDetail = TTimeOffRequest & {
  /** Only there when the reader can answer. */
  approval_id: string | null;
  left_after: number | null;
  over: number;
  years: TTimeOffYear[];
  away_too: TTimeOffAwayToo[];
  work: TTimeOffWork;
  booked: TTimeOffBooked;
};

export type TTimeOffPayload = {
  kind_id: string;
  first_day: string;
  last_day: string;
  first_is_half?: boolean;
  last_is_half?: boolean;
  minutes?: number | null;
  note?: string;
  /** An admin adds it for someone else. */
  person_id?: string;
};

export type TTimeOffPreviewParams = Omit<TTimeOffPayload, "note"> & {
  /** The request that changes, so it isn't in its own way. */
  request_id?: string;
};

export type TTimeOffPreview = {
  amount: number;
  unit: TTimeOffUnit;
  /** Public holidays. */
  skipped: { date: string; name: string }[];
  /** Other days without work, such as weekends. */
  days_off: number;
  years: TTimeOffYear[];
  is_past: boolean;
  needs_approval: boolean;
  /** Who answers, or who only gets to know when it needs no yes. */
  asks: string[];
  /** Why it can't be sent like this. */
  problem: string | null;
  work: TTimeOffWork;
  booked: TTimeOffBooked;
  away_too: TTimeOffAwayToo[];
};

export type TTimeOffFilters = {
  scope: "mine" | "team";
  state?: TTimeOffState;
  person?: string;
  first?: string;
  last?: string;
};

/** Someone who isn't there. Colleagues only get this much. */
export type TTimeOffAway = TTimeOffDays & {
  person: TTimeOffPerson;
  /** False when they work somewhere else. */
  away: boolean;
  back_on: string | null;
  where?: TTimeOffKindName;
  /** For your own, and for people you decide for. */
  request_id?: string;
  state?: "approved" | "waiting";
  kind?: TTimeOffKind;
};

export type TTimeOffAwayList = { today: string; people: TTimeOffAway[] };

/** The days of one kind in the running year. */
export type TTimeOffSum = {
  kind: TTimeOffKind;
  given: number;
  carried_over: number;
  carried_until: string | null;
  /** Carried days that ended before they were used. */
  lapsed: number;
  taken: number;
  planned: number;
  waiting: number;
  left: number;
  over: number;
  /** Why an admin changed the number. */
  note: string;
  changed_by: string | null;
  next_year: {
    first_day: string;
    given: number;
    carried_over: number;
    /** Of that year, what's booked or asked for already. */
    planned: number;
    waiting: number;
    left: number;
    over: number;
  };
};

type TTimeOffYearDays = { first_day: string; last_day: string };

export type TTimeOffSums = {
  year: TTimeOffYearDays;
  sums: TTimeOffSum[];
  /** Who says yes or no to the reader. Empty for the only admin. */
  asks: string[];
};

export type TTimeOffPersonSum = TTimeOffSum & {
  /** Their number every year. Empty: the same as everyone. */
  own_per_year: number | null;
  is_by_hand: boolean;
  /** Their share, for someone who joined during this year. */
  suggested: number | null;
};

export type TTimeOffPersonSums = { person: TTimeOffPerson; joined_on: string; sums: TTimeOffPersonSum[] };

export type TTimeOffTeamSums = { year: TTimeOffYearDays; total: number; results: TTimeOffPersonSums[] };

export type TTimeOffCorrection = {
  person_id: string;
  kind_id: string;
  year_start: string;
  note: string;
  amount?: number;
  /** Null: worked out from the year before. */
  carried_over?: number | null;
  /** Null: the same as everyone. */
  own_per_year?: number | null;
};

export type TTimeOffSettings = {
  /** A month and day such as "01-01". */
  year_starts: string;
  is_set_up: boolean;
  year: TTimeOffYearDays;
};
