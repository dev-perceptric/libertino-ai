/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBilling, TBudgetPeriod } from "./budget";

/** Text with the cents of the currency. There's no profit when costs are in another one. */
type TProfitMoney = { earned: string; cost: string; profit: string | null };

export type TProfitSums = TProfitMoney & {
  people_cost: string;
  expense_cost: string;
  /** Percent */
  margin: string | null;
  worked_minutes: number;
  hour_brought_in: string | null;
};

export type TProfitLine = TProfitSums & {
  id: string;
  name: string;
  billing: TBilling;
  hour_agreed: string | null;
};

export type TCurrencyAmount = { currency: string; amount: string };

/** What's left of a budget after what it cost. */
export type TBudgetProfit = {
  currency: string;
  total: TProfitSums;
  lines: TProfitLine[];
  /** Expenses that aren't on a line */
  off_lines: TProfitMoney | null;
  other_costs: TCurrencyAmount[];
  /** Their time counts as zero. */
  people_without_cost: { user_id: string; name: string; minutes: number }[];
  /** Only for a retainer. Empty when it's every month together. */
  period?: Pick<TBudgetPeriod, "id" | "starts_on" | "ends_on" | "previous_id" | "next_id"> | null;
};

export type TPersonCost = TCurrencyAmount & {
  id: string;
  /** YYYY-MM-DD. Empty: from the start */
  starts_on: string | null;
};

export type TPersonWithCosts = {
  user_id: string;
  name: string;
  avatar_url: string | null;
  has_left: boolean;
  /** In a usual week */
  weekly_hours: number;
  /** What counts today */
  current: TCurrencyAmount | null;
  /** The newest first */
  costs: TPersonCost[];
};

/** What an hour of each person costs. Someone who only sees their own gets nobody else. */
export type TPersonCosts = {
  can_edit: boolean;
  can_change_settings: boolean;
  people_see_own?: boolean;
  /** Of new costs */
  currency: string;
  people: TPersonWithCosts[];
};

export type TPersonCostPayload = { amount: string; starts_on: string | null };
