/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** A reminder of a plan. Days are counted from the day an invoice is due, and below zero before it. */
export type TReminderStep = { days: number; subject: string; text: string };

export type TReminderPlan = {
  id: string;
  name: string;
  is_default: boolean;
  /** Someone sends each reminder by hand */
  asks_first: boolean;
  /** How many clients follow it */
  clients: number;
  steps: TReminderStep[];
};

export type TReminderPlanPayload = Partial<Pick<TReminderPlan, "name" | "is_default" | "asks_first" | "steps">>;

export type TClientReminders = {
  /** Empty: our usual plan */
  plan_id: string | null;
  gets_reminders: boolean;
  /** Empty: ours */
  timezone: string;
  default_timezone: string;
};

export type TReminderReason = "person" | "paid" | "on_its_way" | "credited" | "paused" | "passed" | "no_address" | "";

export type TInvoiceReminder = {
  /** Empty while the invoice is a draft */
  id: string | null;
  /** Empty for one that someone sent by hand */
  days: number | null;
  /** YYYY-MM-DD */
  on: string;
  state: "planned" | "waiting" | "sent" | "skipped";
  /** Why it was skipped */
  reason: TReminderReason;
  subject: string;
  text: string;
  amount: string | null;
  sent_at: string | null;
};

export type TInvoiceReminders = {
  paused: "" | "person" | "refund" | "dispute";
  gets_reminders: boolean;
  last_sent: string | null;
  addresses: string[];
  /** What one that's sent now starts with */
  now: { subject: string; text: string } | null;
  reminders: TInvoiceReminder[];
};

/** A reminder that goes out once someone says so. */
export type TWaitingReminder = {
  id: string;
  invoice_id: string;
  number: string;
  client_name: string;
  left: string;
  currency: string;
  days: number;
  /** What the client reads, with the real number, amount and date in it. */
  subject: string;
  text: string;
};
