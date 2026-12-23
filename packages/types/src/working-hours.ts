/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type THoursPattern = {
  /** Per day from Monday. Seven of them, or fourteen when every other week is different. */
  minutes: number[];
  /** Empty: the workspace's default calendar. */
  calendar_id: string | null;
};

export type THoursChange = THoursPattern & {
  id: string;
  starts_on: string;
  state: "suggested" | "confirmed";
  by: string | null;
};

export type THoursPayload = THoursPattern & {
  starts_on: string;
  /** Left out: your own. Null: the workspace's. */
  user_id?: string | null;
};

export type TPersonHours = THoursPattern & {
  user_id: string;
  name: string;
  avatar_url: string | null;
  /** False while the workspace's hours apply. */
  is_own: boolean;
  next_holiday: { date: string; name: string; is_half_day: boolean } | null;
  /** The newest first. Some can still have to start. */
  changes: THoursChange[];
  suggestion: THoursChange | null;
};

export type TWorkingHours = {
  can_edit: boolean;
  calendars: { id: string; name: string; is_default: boolean }[];
  workspace: THoursPattern & { changes: THoursChange[] };
  people: TPersonHours[];
};

export type THoliday = {
  id: string;
  date: string;
  name: string;
  is_half_day: boolean;
  /** Came with the country. Otherwise someone added it. */
  is_from_country: boolean;
  is_removed: boolean;
};

export type THolidayCalendar = {
  id: string;
  name: string;
  /** Two letters, such as DE. */
  country: string;
  region: string;
  region_name: string;
  is_default: boolean;
  /** How many follow it. Only admins get this. */
  people?: number;
  days: THoliday[];
};

export type THolidayCalendars = { can_edit: boolean; calendars: THolidayCalendar[] };

export type THolidayCalendarPayload = Pick<THolidayCalendar, "name" | "country" | "region">;

export type THolidayCountries = { countries: string[]; regions: { code: string; name: string }[] };
