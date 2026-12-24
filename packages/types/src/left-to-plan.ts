/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** Hours on a budget line, or in one month of a monthly budget. Days are YYYY-MM-DD and the rest is in minutes. */
export type TLineRoom = {
  /** Null for a budget without months */
  first: string | null;
  last: string | null;
  /** Null when nobody said how many hours it has */
  planned_minutes: number | null;
  worked_minutes: number;
  booked_minutes: number;
  /** Only for people who see every maybe */
  maybe_minutes?: number;
  left_minutes: number | null;
  /** What the booking that's being made takes of it */
  asked_minutes: number;
  /** Some of it is on projects this person can't open */
  has_hidden: boolean;
};

export type TBookingLine = {
  id: string;
  name: string;
  budget_id: string;
  budget_name: string;
  client_name: string;
  /** The days fall before or after the budget */
  is_outside: boolean;
  ends_on: string | null;
  rooms: TLineRoom[];
};

export type TBookingLines = {
  /** The one the server takes when nobody picks */
  picked_id: string | null;
  lines: TBookingLine[];
};

/** The booking someone is making, as far as it's filled in. */
export type TBookingLinesParams = {
  project: string;
  issue?: string;
  user?: string[];
  placeholder?: string[];
  first?: string;
  last?: string;
  divide?: string;
  minutes?: number;
  booking?: string;
};

export type TProjectBar = Pick<
  TLineRoom,
  "planned_minutes" | "worked_minutes" | "booked_minutes" | "maybe_minutes" | "left_minutes" | "has_hidden"
> & {
  /** Booked on the project without saying which budget line */
  without_line_minutes: number;
};

export type TNotPlanned = {
  line_id: string;
  line_name: string;
  budget_id: string;
  budget_name: string;
  client_name: string;
  project_id: string | null;
  project_name: string | null;
  first: string | null;
  last: string | null;
  left_minutes: number;
  placeholder_minutes: number;
  placeholders: string[];
  has_hidden: boolean;
};

export type TNotPlannedList = {
  results: TNotPlanned[];
  total: number;
  total_minutes: number;
  /** Whether there's any sold work at all. Without it an empty list isn't good news */
  has_sold: boolean;
};
