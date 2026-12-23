/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TBillingSettings,
  TBillingSettingsPayload,
  TClientBilling,
  TClientBillingPayload,
  TTaxRate,
  TTaxRatePayload,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** Our own details for invoices, the tax rates, and what goes on a client's invoices. */
export class BillingService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  settings(workspaceSlug: string): Promise<TBillingSettings> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/billing-settings/`));
  }

  updateSettings(workspaceSlug: string, data: TBillingSettingsPayload): Promise<TBillingSettings> {
    return readApi(this.patch(`/api/workspaces/${workspaceSlug}/billing-settings/`, data));
  }

  taxRates(workspaceSlug: string): Promise<TTaxRate[]> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/tax-rates/`));
  }

  createTaxRate(workspaceSlug: string, data: TTaxRatePayload): Promise<TTaxRate> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/tax-rates/`, data));
  }

  updateTaxRate(workspaceSlug: string, rateId: string, data: TTaxRatePayload): Promise<TTaxRate> {
    return readApi(this.patch(`/api/workspaces/${workspaceSlug}/tax-rates/${rateId}/`, data));
  }

  deleteTaxRate(workspaceSlug: string, rateId: string): Promise<void> {
    return readApi(this.delete(`/api/workspaces/${workspaceSlug}/tax-rates/${rateId}/`));
  }

  client(workspaceSlug: string, clientId: string): Promise<TClientBilling> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/clients/${clientId}/billing/`));
  }

  updateClient(workspaceSlug: string, clientId: string, data: TClientBillingPayload): Promise<TClientBilling> {
    return readApi(this.patch(`/api/workspaces/${workspaceSlug}/clients/${clientId}/billing/`, data));
  }
}
