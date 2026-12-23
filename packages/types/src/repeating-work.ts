/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TRepeatUnit = "day" | "week" | "month" | "year";

export type TRepeatCopyKey = "text" | "people" | "sub_items" | "checklists" | "files" | "labels";

export type TRepeatRuleState = "running" | "paused" | "stopped" | "ended";

/** When something repeats. */
export type TRepeatSchedule = {
  unit: TRepeatUnit;
  every: number;
  /** Monday is 0. Only for weeks. */
  weekdays: number[];
  /** 31 is the last day of the month. Only for months and years. */
  month_day: number | null;
};

export type TRepeatRulePayload = TRepeatSchedule & {
  /** YYYY-MM-DD */
  next_date: string;
  ends_on: string | null;
  waits_for_last: boolean;
  copies: TRepeatCopyKey[];
  /** Days after it shows up. Empty means no due date. */
  due_after: number | null;
};

export type TRepeatRule = Omit<TRepeatRulePayload, "next_date"> & {
  id: string;
  name: string;
  /** Empty when the original was deleted. */
  work_item: { id: string; name: string; sequence_id: number; archived: boolean } | null;
  next_date: string | null;
  state: TRepeatRuleState;
  /** The newest copy. */
  last: { id: string; date: string; sequence_id: number } | null;
  created_by: string | null;
};

export type TRepeatOriginal = { id: string; name: string; sequence_id: number };

export type TRepeatRuleList = {
  results: TRepeatRule[];
  total: number;
  /** The original of a copy. Only when asked for one work item. */
  made_from?: TRepeatOriginal | null;
};

export type TRepeatDatesParams = TRepeatSchedule &
  Pick<TRepeatRulePayload, "ends_on"> & {
    /** Needed for a new rule. */
    next_date?: string;
    /** The rule these are changes to. Without a `next_date` it keeps its own. */
    rule?: string;
  };
