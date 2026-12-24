/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TLogoProps } from "./common";

/** How a booking's hours are divided: all of someone's day, the same every day, or one total over the days. */
export type TBookingDivide = "full" | "per_day" | "total";

/** Days are written as YYYY-MM-DD and everything else is in whole minutes. */
export type TBookingDays = { first_day: string; last_day: string };

export type TBooking = TBookingDays & {
  id: string;
  /** Another one after every change. Send it along, so nobody overwrites what someone else just did. */
  version: string;
  user_id: string | null;
  placeholder_id: string | null;
  project_id: string;
  work_item: { id: string; label: string } | null;
  /** The budget line it takes hours of. Missing while budgets are off. */
  service_id?: string | null;
  divide: TBookingDivide;
  /** Per day or in total. Null for full days. */
  minutes: number | null;
  /** Of the whole booking, also outside the days that were asked for. */
  all_minutes: number;
  is_firm: boolean;
  note: string;
  series_id: string | null;
  can_change: boolean;
  /** Where `hours` starts, counted in days from the first one of the plan. */
  from: number;
  hours: number[];
  /** Working days it covers on which the person is off. */
  away_days: number;
};

export type TDayOff = {
  /** Counted in days from the first one of the plan. */
  at: number;
  kind: "holiday" | "time_off";
  /** Of the holiday. Time off never says more. */
  name: string | null;
  minutes: number;
};

type TBusy = {
  /** Work on private projects the reader isn't in, per day. */
  busy: number[];
  busy_maybe: number[];
};

export type TPlanPerson = TBusy & {
  id: string;
  name: string;
  avatar_url: string | null;
  has_left: boolean;
  /** The minutes they can work, per day. */
  room: number[];
  off: TDayOff[];
};

export type TPlaceholderPayload = {
  name: string;
  role: string;
  color: string;
  minutes_per_week: number | null;
};

export type TPlaceholder = TPlaceholderPayload & { id: string };

export type TPlanPlaceholder = TPlaceholder &
  TBusy & {
    /** Null without hours per week, because then there's nothing to compare with. */
    room: number[] | null;
  };

export type TPlanProject = {
  id: string;
  name: string;
  identifier: string;
  logo_props: TLogoProps;
  client_ids: string[];
  first_day: string | null;
  last_day: string | null;
  is_open: boolean;
  can_open: boolean;
  can_book: boolean;
  /** The reader can only book themselves here. */
  only_self: boolean;
  team_ids: string[];
};

export type TPlanUndoAction = "book" | "repeat" | "change" | "delete" | "move" | "hand_over" | "split" | "copy_week";

/** The reader's latest change that can be undone. */
export type TPlanUndo = { id: string; action: TPlanUndoAction; count: number };

export type TPlanSettings = { can_book_self: boolean; shows_maybe: boolean };

export type TPlanSpan = { first: string; days: number };

export type TPlan = TPlanSpan & {
  can: { book: boolean; book_self: boolean; manage: boolean };
  settings: TPlanSettings;
  people: TPlanPerson[];
  placeholders: TPlanPlaceholder[];
  projects: TPlanProject[];
  clients: { id: string; name: string }[];
  bookings: TBooking[];
  undo: TPlanUndo | null;
};

/** What the server says after every change of bookings. */
export type TPlanAnswer = {
  bookings: TBooking[];
  removed: string[];
  /** What stayed as it was or wasn't made, such as repeats on days off and copies that are there already. */
  left_out: number;
  undo: TPlanUndo | null;
};

export type TBookingRepeat = { every: "week" | "month"; until: string };

type TBookingValues = TBookingDays & {
  project_id: string;
  divide: TBookingDivide;
  minutes: number | null;
  is_firm: boolean;
  note: string;
  issue_id: string | null;
  service_id: string | null;
};

export type TNewBookingPayload = Pick<TBookingValues, "project_id" | "first_day" | "last_day"> &
  Partial<TBookingValues> & {
    user_ids: string[];
    placeholder_ids: string[];
    repeat?: TBookingRepeat | null;
    /** A yes to adding people to the project. */
    add_people?: boolean;
  };

/** Which ones of a repeat change along. */
export type TBookingScope = "one" | "later" | "all";

/** One of the two. The server empties the other. */
export type TBookedPerson = { user_id: string } | { placeholder_id: string };

export type TBookingChange = Partial<TBookingValues> & {
  user_id?: string;
  placeholder_id?: string;
  repeat?: TBookingRepeat | null;
  add_people?: boolean;
};

export type TPickedBooking = Pick<TBooking, "id" | "version">;

export type TBookingsChange =
  | { action: "move"; bookings: TPickedBooking[]; days: number }
  | ({ action: "hand_over"; add_people?: boolean } & TBookedPerson &
      ({ bookings: TPickedBooking[] } | { from_placeholder_id: string }))
  | { action: "delete"; bookings: TPickedBooking[] }
  | { action: "split"; bookings: TPickedBooking[]; on: string }
  | ({ action: "copy_week"; first_day: string; add_people?: boolean } & TBookedPerson);

/** What the server answers when someone has to join the project first, or was faster. */
export type TPlanError = {
  error?: string;
  code?: "adds_people" | "changed" | "gone";
  people?: { id: string; name: string }[];
  /** How many bookings a placeholder still has. */
  bookings?: number;
};

export type TPlanGrouping = "person" | "project";
export type TPlanSort = "name" | "free";
/** Two weeks, six weeks or six months, in days. */
export type TPlanLength = 14 | 42 | 182;

export type TPlanViewSettings = {
  by: TPlanGrouping;
  span: TPlanLength;
  sort: TPlanSort;
  /** Placeholders too. */
  person_ids: string[];
  project_ids: string[];
  client_ids: string[];
};

export type TPlanView = { id: string; name: string; settings: TPlanViewSettings };

export type TMyBooking = {
  id: string;
  /** Null for a private project the reader isn't in anymore. */
  project: Pick<TPlanProject, "id" | "name" | "logo_props"> | null;
  work_item: TBooking["work_item"];
  minutes: number;
  is_firm: boolean;
  note: string;
  /** Null while Time is turned off. */
  logged_minutes: number | null;
};

export type TMyPlanDay = {
  date: string;
  room: number;
  booked: number;
  off: Omit<TDayOff, "at"> | null;
  bookings: TMyBooking[];
};

export type TMyPlan = { first: string; today: string; shows_maybe: boolean; days: TMyPlanDay[] };
