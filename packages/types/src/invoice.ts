/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBankDetails, TBillingAddress, TInvoiceRecipient } from "./billing";
import type { TPriceUnit } from "./budget";

export type TInvoiceKind = "invoice" | "credit_note";

export type TInvoiceState = "draft" | "scheduled" | "sent" | "partly_paid" | "paid" | "credited";

export type TInvoiceRef = { id: string; number: string };

export type TInvoiceFile = { id: string; name: string; size: number };

/** One invoice in a list. Amounts are text with the cents of the currency, and below zero on a credit note. */
export type TInvoiceRow = {
  id: string;
  kind: TInvoiceKind;
  /** Empty until it's sent */
  number: string;
  state: TInvoiceState;
  is_overdue: boolean;
  client_id: string;
  client_name: string;
  owner_id: string | null;
  owner_name: string | null;
  currency: string;
  /** YYYY-MM-DD */
  date: string | null;
  due_date: string | null;
  send_on: string | null;
  subtotal: string;
  tax: string;
  total: string;
  still_to_pay: string | null;
  version: number;
  can_edit: boolean;
  can_send: boolean;
  sent_at: string | null;
  opened_at: string | null;
  credits: TInvoiceRef | null;
  replaces: TInvoiceRef | null;
  credit_notes: (TInvoiceRef & { state: TInvoiceState; date: string | null; total: string })[];
  /** Only in a list, like the next two */
  days_late?: number;
  /** A bank payment that takes a few days */
  on_its_way?: string | null;
  /** Money went back, and nobody said why yet */
  has_question?: boolean;
};

export type TInvoiceParty = {
  name: string;
  address: TBillingAddress;
  tax_number: string;
  company_number: string;
};

export type TInvoiceContentLine = {
  text: string;
  minutes: number;
  quantity: string | null;
  /** Empty for a part of a fixed price */
  unit: TPriceUnit | "";
  price: string | null;
  /** Percent */
  discount: string;
  tax_percent: string | null;
  amount: string;
};

export type TInvoiceTax = { name: string; percent: string; note: string; subtotal: string; amount: string };

export type TInvoiceHours = { date: string; text: string; minutes: number; person?: string; note?: string };

/** The document itself. The page, the PDF and the client all get these fields. Its amounts are never below zero. */
export type TInvoiceContent = {
  kind: TInvoiceKind;
  number: string;
  date: string | null;
  due_date: string | null;
  language: string;
  currency: string;
  seller: TInvoiceParty & { bank: TBankDetails };
  buyer: TInvoiceParty;
  reference: string;
  po_number: string;
  note: string;
  period: { from: string; to: string } | null;
  corrects: { number: string; date: string } | null;
  lines: TInvoiceContentLine[];
  subtotal: string;
  taxes: TInvoiceTax[];
  total: string;
  /** Only when the client had credit to use */
  credit_used?: string;
  to_pay?: string;
  files: TInvoiceFile[];
  hours: TInvoiceHours[] | null;
};

export type TInvoiceGroup = "line" | "work_item" | "person" | "week" | "total";

/** A line as the team edits it. */
export type TInvoiceLine = {
  id: string;
  /** Empty for a typed line */
  budget_id: string | null;
  service_id: string | null;
  month: string | null;
  text: string;
  minutes: number;
  quantity: string | null;
  unit: TPriceUnit | "";
  price: string | null;
  discount: string;
  tax_rate_id: string | null;
  /** What it comes to without a discount or a typed amount */
  usual: string;
  amount: string;
  /** What nobody credited yet. Only on a sent invoice */
  left: string | null;
  is_custom: boolean;
  /** More than was agreed */
  is_over: boolean;
  /** Hours that are followed until the invoice goes out */
  is_hours: boolean;
  /** Something that was bought. Only said on a draft */
  is_expense: boolean;
  changed: { minutes_before: number; price_before: string | null; amount_before: string | null } | null;
};

/** What a budget on the invoice agreed on, and how much of that is invoiced. */
export type TInvoiceBudget = {
  id: string;
  name: string;
  agreed: string | null;
  invoiced: string;
  this_invoice: string;
  /** How much of those two is on top of what was agreed */
  extra: string;
  left: string | null;
  /** Hours past a ceiling that nobody bills yet */
  over_minutes: number;
  service_ids_over: string[];
  waiting_minutes: number;
  not_extra_anymore: number;
  /** Empty when it has no hours on this invoice */
  group_by: TInvoiceGroup | null;
};

export type TInvoiceEmail = {
  id: string;
  email: string;
  name: string;
  state: "waiting" | "sending" | "sent" | "failed";
  problem: string;
  sent_at: string | null;
};

export type TInvoiceQuestion = { id: string; name: string; email: string; text: string; created_at: string };

export type TInvoiceMissing = {
  key:
    | "legal_name"
    | "address"
    | "bank"
    | "payment_days"
    | "tax"
    | "tax_number"
    | "client_address"
    | "client_tax_number"
    | "recipient"
    | "lines";
  /** Where to fill it in */
  url?: string | null;
};

export type TInvoice = TInvoiceRow & {
  /** The other draft of a fix. Sending the new invoice sends both. */
  goes_with: string | null;
  reference: string;
  po_number: string;
  note: string;
  /** Empty: as its budgets say */
  shows_hours: boolean | null;
  /** Take off what the client has with us */
  uses_credit: boolean;
  /** Empty for who doesn't see all money */
  client_credit: string | null;
  /** Whether credit comes off a draft when it's sent. Also for who can't read how much */
  may_use_credit: boolean;
  paid_on: string | null;
  content: TInvoiceContent;
  /** The look of our documents, or the one of the day it was sent */
  style: TInvoiceStyle;
  lines: TInvoiceLine[];
  budgets: TInvoiceBudget[];
  missing: TInvoiceMissing[];
  /** An invoice with a later date went out already */
  date_warning: { number: string; date: string } | null;
  /** Opens it without signing in */
  link: string | null;
  emails: TInvoiceEmail[];
  files: TInvoiceFile[];
  questions: TInvoiceQuestion[];
  recipients: TInvoiceRecipient[];
  /** What the email of a draft starts with, from our settings */
  email_text: string;
};

export type TInvoicePayload = {
  owner_id?: string;
  date?: string | null;
  due_date?: string | null;
  reference?: string;
  po_number?: string;
  note?: string;
  shows_hours?: boolean | null;
  uses_credit?: boolean;
  discount?: string;
};

export type TInvoiceLinePayload = {
  text?: string;
  quantity?: string;
  unit?: TPriceUnit;
  price?: string;
  tax_rate_id?: string | null;
  discount?: string;
  /** Empty: follow the hours again */
  amount?: string | null;
  is_confirmed?: boolean;
};

/** Something of a budget that can be billed. */
export type TInvoiceChoice = { is_suggested: boolean } & (
  | {
      key: "hours";
      minutes: number;
      amount: string;
      waiting_minutes: number;
      over_minutes: number;
      over_amount: string;
    }
  | { key: "part"; agreed: string; left: string }
  | { key: "plan_part"; part_id: string; text: string; minutes: number; amount: string }
  | { key: "rest"; minutes: number; amount: string }
  | { key: "expenses"; count: number; minutes: number; amount: string }
  | {
      key: "month";
      month: string;
      fee: string;
      extra_minutes: number;
      extra_amount: string;
      waiting_minutes: number;
    }
);

export type TInvoiceChoiceBudget = {
  id: string;
  name: string;
  number: string;
  currency: string;
  is_finished: boolean;
  choices: TInvoiceChoice[];
  /** Names of lines with hours and no price */
  unpriced_lines: string[];
};

export type TInvoiceChoices = {
  client_id: string;
  currency: string;
  until: string;
  budgets: TInvoiceChoiceBudget[];
};

export type TInvoicePick = {
  budget_id: string;
  group_by?: TInvoiceGroup;
  choices: {
    key: TInvoiceChoice["key"];
    until?: string;
    percent?: string;
    amount?: string;
    month?: string;
    parts?: ("fee" | "extra")[];
    /** With `plan_part` */
    part_id?: string;
  }[];
};

export type TNewInvoice = {
  client_id: string;
  currency: string;
  budgets?: TInvoicePick[];
  is_confirmed?: boolean;
};

export type TReadyClient = {
  client_id: string;
  client_name: string;
  currency: string;
  amount: string;
  minutes: number;
  waiting_minutes: number;
  problem: "address" | "recipient" | null;
  budgets: {
    id: string;
    name: string;
    amount: string;
    choices: {
      key: TInvoiceChoice["key"];
      month?: string;
      part_id?: string;
      text?: string;
      amount: string;
      minutes: number;
    }[];
  }[];
};

export type TReadyToInvoice = {
  until: string;
  can_place: boolean;
  clients: TReadyClient[];
  /** Hours that aren't on a budget. The amount is what they'd come to at the client's rate. */
  unplaced: {
    client_id: string;
    client_name: string;
    minutes: number;
    currency: string;
    amount: string;
    budget_ids: string[];
  }[];
};

export type TReadyDrafts = {
  results: { client_id: string; currency: string; invoice_ids: string[]; error: string | null }[];
};

export type TSendInvoice = {
  version: number;
  total: string;
  how: "email" | "self";
  contact_ids: string[];
  emails: string[];
  message: string;
  date: string | null;
  due_date: string | null;
  send_on: string | null;
  is_confirmed?: boolean;
  /** What to do with money that was paid too much */
  money_over?: "refund" | "credit" | null;
};

export type TCreditInvoice = {
  /** An empty amount: everything that's left of the line */
  lines: { line_id: string; amount: string | null; bill_again: boolean }[];
  note: string;
};

/** Why a change to an invoice wasn't saved. */
export type TInvoiceProblem = {
  error?: string;
  field?: string;
  code?:
    | "changed"
    | "sent"
    | "scheduled"
    | "missing"
    | "over_agreed"
    | "money_over"
    | "goes_together"
    | "has_draft"
    | "credited"
    | "draft"
    | "closed";
  /** With `changed`: the newest version */
  invoice?: TInvoice;
  /** With `changed`: "names" when we took names off its lines. Otherwise something else is different. */
  about?: "names";
  missing?: TInvoiceMissing[];
  over?: string;
  amount?: string;
  id?: string;
};

/** An invoice as its client sees it. */
export type TPortalInvoiceRow = {
  id: string;
  kind: TInvoiceKind;
  number: string;
  date: string;
  due_date: string | null;
  currency: string;
  total: string;
  /** Empty for a credit note */
  still_to_pay: string | null;
  /** Bank payments that take a few days */
  on_its_way: string | null;
  /** Some of it went back, and nobody has to pay until it's clear what that was for */
  is_on_hold: boolean;
  state: "to_pay" | "partly_paid" | "paid" | "credited" | null;
  is_overdue: boolean;
  company_name: string;
  corrects_number: string | null;
};

/** In a list it also says whether it can be paid online right now. */
export type TPortalInvoiceListRow = TPortalInvoiceRow & { can_pay: boolean };

export type TInvoiceStyle = { name: string; logo: string; accent_color: string; font: string; footer: string };

/** Through the link in an email, nothing has an id. */
export type TPortalInvoice = Omit<TPortalInvoiceRow, "id"> & {
  id?: string;
  content: TInvoiceContent;
  style: TInvoiceStyle;
  credit_notes: { id?: string; number: string; date: string; total: string }[];
  can_ask: boolean;
};
