/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TClientReminders,
  TInvoiceReminders,
  TReminderPlan,
  TReminderPlanPayload,
  TWaitingReminder,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

type TPlans = { plans: TReminderPlan[] };

export type TReminderAction =
  | { action: "pause" }
  | { action: "resume" }
  | { action: "send_now"; subject: string; text: string };

/** Emails about invoices that are still open. */
export class RemindersService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** The address of the plans, or of one of them. Each change answers with all plans. */
  private url(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/reminder-plans/${path}`;
  }

  plans(workspaceSlug: string): Promise<TPlans> {
    return readApi(this.get(this.url(workspaceSlug)));
  }

  createPlan(workspaceSlug: string, data: TReminderPlanPayload): Promise<TPlans> {
    return readApi(this.post(this.url(workspaceSlug), data));
  }

  updatePlan(workspaceSlug: string, planId: string, data: TReminderPlanPayload): Promise<TPlans> {
    return readApi(this.patch(this.url(workspaceSlug, `${planId}/`), data));
  }

  removePlan(workspaceSlug: string, planId: string): Promise<TPlans> {
    return readApi(this.delete(this.url(workspaceSlug, `${planId}/`)));
  }

  client(workspaceSlug: string, clientId: string): Promise<TClientReminders> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/clients/${clientId}/reminders/`));
  }

  updateClient(
    workspaceSlug: string,
    clientId: string,
    data: Partial<Omit<TClientReminders, "default_timezone">>
  ): Promise<TClientReminders> {
    return readApi(this.patch(`/api/workspaces/${workspaceSlug}/clients/${clientId}/reminders/`, data));
  }

  /** On a draft with its dates: what would be planned. */
  invoice(
    workspaceSlug: string,
    invoiceId: string,
    params: { date?: string; due_date?: string; today: string }
  ): Promise<TInvoiceReminders> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/invoices/${invoiceId}/reminders/`, { params }));
  }

  changeInvoice(
    workspaceSlug: string,
    invoiceId: string,
    data: TReminderAction,
    today: string
  ): Promise<TInvoiceReminders> {
    return readApi(
      this.post(`/api/workspaces/${workspaceSlug}/invoices/${invoiceId}/reminders/`, data, { params: { today } })
    );
  }

  changeOne(
    workspaceSlug: string,
    invoiceId: string,
    reminderId: string,
    action: "skip" | "send",
    today: string
  ): Promise<TInvoiceReminders> {
    return readApi(
      this.post(
        `/api/workspaces/${workspaceSlug}/invoices/${invoiceId}/reminders/${reminderId}/`,
        { action },
        { params: { today } }
      )
    );
  }

  waiting(workspaceSlug: string): Promise<{ results: TWaitingReminder[]; total: number }> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/reminders/waiting/`));
  }
}
