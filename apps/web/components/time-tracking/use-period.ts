/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { endOfMonth, endOfWeek, startOfMonth, startOfWeek, subMonths, subWeeks } from "date-fns";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { toPayloadDate } from "./helper";

export const TIME_PERIODS = ["this_week", "last_week", "this_month", "last_month"] as const;

export type TTimePeriod = (typeof TIME_PERIODS)[number];

/** First and last day of the period, with weeks that start on the reader's own first day. */
export const usePeriodDays = (period: TTimePeriod) => {
  const { data: userProfile } = useUserProfile();
  const week = { weekStartsOn: userProfile?.start_of_the_week };
  const now = new Date();
  const isMonth = period === "this_month" || period === "last_month";
  const day = { this_week: now, last_week: subWeeks(now, 1), this_month: now, last_month: subMonths(now, 1) }[period];
  return {
    isMonth,
    start: toPayloadDate(isMonth ? startOfMonth(day) : startOfWeek(day, week)),
    end: toPayloadDate(isMonth ? endOfMonth(day) : endOfWeek(day, week)),
  };
};
