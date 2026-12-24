/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** Who pays: the client on their next invoice, the price that covers it already, or the agency itself. */
export const EXPENSE_PAYERS = ["client", "included", "us"] as const;
export type TExpensePayer = (typeof EXPENSE_PAYERS)[number];

export const EXPENSE_STATES = ["unplaced", "to_bill", "not_billed", "invoiced"] as const;
export type TExpenseState = (typeof EXPENSE_STATES)[number];

/** Amounts are text with the cents of their currency. */
export type TExpense = {
  id: string;
  /** Such as EXP-0042 */
  number: string;
  /** YYYY-MM-DD */
  date: string;
  vendor: string;
  text: string;
  payer: TExpensePayer;
  state: TExpenseState;
  budget: { id: string; name: string; currency: string; can_open: boolean } | null;
  line: { id: string; name: string } | null;
  client: { id: string; name: string } | null;
  person: { id: string; name: string } | null;
  /** As it's on the receipt, tax included */
  amount: string;
  tax: string;
  currency: string;
  /** In the currency of the budget, without tax */
  net_amount: string;
  has_receipt: boolean;
  /** No once it's on an invoice or its budget is finished. */
  can_edit: boolean;
  /** Only for people who see the money of its budget. Percent */
  markup?: string;
  billable_amount?: string;
  show_client?: boolean;
};

export type TExpenseFilters = {
  budget?: string;
  client?: string;
  person?: string;
  state?: TExpenseState;
  /** YYYY-MM-DD, both included */
  since?: string;
  until?: string;
};

/** Of the whole list, one for each currency. */
export type TExpenseTotals = { currency: string; net_amount: string; billable_amount: string };

export type TExpenses = {
  total: number;
  /** Only for people who see all money. */
  totals?: TExpenseTotals[];
  results: TExpense[];
};

export type TExpensePayload = {
  budget_id?: string | null;
  service_id?: string | null;
  client_id?: string | null;
  person_id?: string;
  date: string;
  vendor?: string;
  text: string;
  payer: TExpensePayer;
  amount: string;
  tax?: string;
  currency?: string;
  net_amount?: string | null;
  markup?: string;
  show_client?: boolean;
};

export type TPlaceExpensesPayload = { expense_ids: string[]; budget_id: string; service_id?: string };

export type TPlacedExpenses = {
  placed: string[];
  refused: { id: string; reason: string; error: string }[];
};
