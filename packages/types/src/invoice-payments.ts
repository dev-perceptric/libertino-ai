/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TPaymentKind = "payment" | "refund" | "written_off" | "moved_to_credit" | "credit_used";

export type TPaymentHow = "card" | "bank_debit" | "transfer" | "cash" | "other";

export type TPaymentState = "done" | "waiting" | "failed";

/** A bank payment that takes a few days */
export type TPaymentOnItsWay = { amount: string; date: string };

/** Something that changed what's left of an invoice. Amounts are text with the cents of the currency. */
export type TInvoicePayment = {
  id: string;
  kind: TPaymentKind;
  amount: string;
  /** YYYY-MM-DD */
  date: string;
  how: TPaymentHow | "";
  state: TPaymentState;
  note: string;
  /** Empty when it came from Stripe */
  typed_by: string | null;
  /** What a refund was for, once someone said so */
  answer: "credit" | "to_pay" | "";
  can_change: boolean;
  /** Whether the answer about a refund can still be another one */
  can_answer: boolean;
  /** Money we still have to give back */
  is_promised: boolean;
  is_dispute: boolean;
  /** Only for people who may open it in Stripe */
  stripe_url: string | null;
};

/** Money went back, and nobody said why yet. */
export type TRefundQuestion = {
  payment_id: string;
  amount: string;
  is_dispute: boolean;
  /** How much of the invoice is credited and covers it */
  credit: string;
  left_after_credit: string;
  left_after_to_pay: string;
};

export type TInvoicePayments = {
  currency: string;
  total: string;
  credited: string;
  left: string;
  state: string;
  /** What the client has with us for a next invoice. Empty for who doesn't see all money */
  client_credit: string | null;
  can_record: boolean;
  online: { is_ready: boolean; is_open: boolean; on_its_way: TPaymentOnItsWay | null };
  question: TRefundQuestion | null;
  payments: TInvoicePayment[];
};

export type TPaymentPayload = {
  kind?: "payment" | "refund" | "written_off";
  amount?: string;
  date?: string;
  how?: TPaymentHow;
  note?: string;
  write_off_rest?: boolean;
  /** Another answer about a refund */
  answer?: "credit" | "to_pay";
};

/** A line of a bank statement. Nothing else of the file goes to the server. */
export type TBankLine = { date: string; amount: string; text: string };

/** One of several lines that say exactly the same. The first is 1. */
type TCountedLine = { nth: number };

export type TBankMatch = {
  invoice_id: string;
  number: string;
  client_name: string;
  left: string;
  amount: string;
  /** What gave it away: its number, the name of the client with the amount, or only the amount */
  why: "number" | "name" | "amount";
};

export type TBankMatches = {
  lines: (TCountedLine & { index: number; is_recorded: boolean; matches: TBankMatch[] })[];
  skipped: number;
};

export type TBankPayment = {
  invoice_id: string;
  amount: string;
  date: string;
  note: string;
  line: TBankLine & TCountedLine;
};

export type TBankRecorded = { recorded: number; failed: { index: number; error: string }[] };

export type TPaymentAccountState = "unfinished" | "checking" | "ready" | "restricted";

/** The Stripe account clients pay to. */
export type TPaymentAccount = {
  state: TPaymentAccountState | null;
  /** False when the server has no Stripe keys */
  is_offered: boolean;
  /** The record that has the history of connecting and stopping. Empty when that never happened */
  history_id: string | null;
  /** Whose keys the server has: of a platform that connects accounts, or of one account */
  keys?: "connect" | "own";
  is_live?: boolean;
  can_take?: string[];
  allows_part?: boolean;
  connected_by?: string | null;
  connected_at?: string | null;
};

export type TPayRefusal = "paid" | "credited" | "on_its_way" | "refund" | "not_ready" | "too_small" | "currency" | "";

/** What a client can do about an invoice that's open. */
export type TClientPay = {
  can_pay: boolean;
  why_not: TPayRefusal;
  left: string;
  currency: string;
  allows_part: boolean;
  smallest: string;
  paid: { date: string; amount: string; is_refund: boolean }[];
  on_its_way: TPaymentOnItsWay | null;
  /** The last try, when the bank said no and nothing came in after it */
  failed: TPaymentOnItsWay | null;
  agency: string;
};

export type TInvoiceAge = "not_due" | "up_to_30" | "up_to_60" | "older";

export type TInvoiceSum = { count: number; amount: string };

export type TCurrencyTotals = {
  currency: string;
  drafts: TInvoiceSum;
  open: TInvoiceSum;
  overdue: TInvoiceSum;
  paid: TInvoiceSum;
  ages: Record<TInvoiceAge, string>;
};

export type TInvoiceTotals = { currencies: TCurrencyTotals[] };

/** A file for the bookkeeper. It's kept for a week. */
export type TInvoiceExport = {
  id: string;
  state: "making" | "ready" | "failed";
  from: string;
  to: string;
  invoice_count: number;
  has_file: boolean;
};
