/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TPaymentPlan,
  TPaymentPlanPayload,
  TRetainerInvoicing,
  TRetainerInvoicingSettings,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** Invoices that a budget makes by itself: the parts of a fixed price, and the periods of a retainer. */
export class PlannedInvoicesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** The address of a budget, or of something in it. */
  private url(workspaceSlug: string, budgetId: string, path: string): string {
    return `/api/workspaces/${workspaceSlug}/budgets/${budgetId}/${path}`;
  }

  plan(workspaceSlug: string, budgetId: string, lineId: string): Promise<TPaymentPlan> {
    return readApi(this.get(this.url(workspaceSlug, budgetId, `lines/${lineId}/payment-plan/`)));
  }

  /** With `is_check` it's only worked out. */
  savePlan(
    workspaceSlug: string,
    budgetId: string,
    lineId: string,
    data: TPaymentPlanPayload & { is_check?: boolean }
  ): Promise<TPaymentPlan> {
    return readApi(this.put(this.url(workspaceSlug, budgetId, `lines/${lineId}/payment-plan/`), data));
  }

  removePlan(workspaceSlug: string, budgetId: string, lineId: string): Promise<TPaymentPlan> {
    return readApi(this.delete(this.url(workspaceSlug, budgetId, `lines/${lineId}/payment-plan/`)));
  }

  draftPart(
    workspaceSlug: string,
    budgetId: string,
    partId: string,
    today: string
  ): Promise<{ invoice_id: string }> {
    return readApi(
      this.post(this.url(workspaceSlug, budgetId, `payment-plan-parts/${partId}/draft/`), {}, { params: { today } })
    );
  }

  invoicing(workspaceSlug: string, budgetId: string, today: string): Promise<TRetainerInvoicing> {
    return readApi(this.get(this.url(workspaceSlug, budgetId, "invoicing/"), { params: { today } }));
  }

  updateInvoicing(
    workspaceSlug: string,
    budgetId: string,
    data: Partial<TRetainerInvoicingSettings>,
    today: string
  ): Promise<TRetainerInvoicing> {
    return readApi(this.patch(this.url(workspaceSlug, budgetId, "invoicing/"), data, { params: { today } }));
  }

  draftPeriod(
    workspaceSlug: string,
    budgetId: string,
    periodId: string,
    today: string
  ): Promise<{ invoice_id: string }> {
    return readApi(
      this.post(
        this.url(workspaceSlug, budgetId, "invoicing/draft/"),
        { period_id: periodId },
        { params: { today } }
      )
    );
  }
}
