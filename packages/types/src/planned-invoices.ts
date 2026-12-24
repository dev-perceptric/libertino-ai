/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TInvoiceRef, TInvoiceState } from "./invoice";

export type TPlanPartWhen = "click" | "date" | "milestone";

export type TPlanPartState = "waiting" | "ready" | "drafted" | "sent" | "paid";

export type TPlanPartInvoice = TInvoiceRef & { state: TInvoiceState };

/** A part of a fixed price that gets its own invoice. */
export type TPlanPart = {
  /** Empty until it's saved */
  id: string | null;
  text: string;
  /** Percent. Empty when the amount was typed */
  share: string | null;
  amount: string;
  when: TPlanPartWhen;
  /** YYYY-MM-DD, with `date` */
  on: string | null;
  milestone: { id: string; name: string; date: string | null; is_done: boolean } | null;
  state: TPlanPartState | null;
  invoice: TPlanPartInvoice | null;
};

export type TPaymentPlan = {
  price: string;
  currency: string;
  adds_up: boolean;
  /** What's missing, or below zero when it's too much */
  difference: string;
  parts: TPlanPart[];
};

export type TPlanPartPayload = {
  id?: string;
  text: string;
  when: TPlanPartWhen;
  on?: string | null;
  milestone_id?: string | null;
} & ({ share: string } | { amount: string });

/** Parts we typed, or a price in equal parts. */
export type TPaymentPlanPayload = { parts: TPlanPartPayload[] } | { equal: number };

/** When and what a client pays for a fixed price, as they see it. */
export type TClientPaymentPlan = {
  budget_name: string;
  client_name: string;
  currency: string;
  parts: {
    text: string;
    amount: string;
    when: TPlanPartWhen;
    on: string | null;
    milestone: string | null;
    is_paid: boolean;
    invoice_id: string | null;
  }[];
};

export type TBillsAt = "" | "start" | "end";

export type TRetainerInvoicingSettings = {
  /** Empty: someone makes them by hand */
  bills_at: TBillsAt;
  bills_as: "draft" | "send";
  /** The first day of the first period that's billed by itself */
  bills_from: string | null;
  approval_wait_days: number;
};

export type TRetainerMonth = {
  period_id: string;
  starts_on: string;
  fee: string;
  extra: string;
  invoiced: string;
  /** Below zero: too much is invoiced */
  open: string;
  invoices: TPlanPartInvoice[];
};

/** How a retainer turns into invoices, with what's invoiced for each period. */
export type TRetainerInvoicing = TRetainerInvoicingSettings & {
  currency: string;
  every: "week" | "month" | "quarter" | "year";
  /** May they pick that it's sent without a look */
  can_send: boolean;
  /** Why it can't be sent by itself yet */
  problems: { key: string; url: string | null }[];
  next: {
    on: string;
    month: string;
    amount: string;
    extra: string;
    is_estimate: boolean;
    /** Hours still wait for approval, until this day at the latest */
    waits_until: string | null;
  } | null;
  months: TRetainerMonth[];
};
