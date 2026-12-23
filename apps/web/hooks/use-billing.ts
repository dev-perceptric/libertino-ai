/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// hooks
import { useInvoiceAccess } from "@/hooks/use-invoices";
// services
import { BillingService } from "@/services/billing.service";

export const billingService = new BillingService();

// Starts like the time lists: an invoice that waits for these details looks again when they change
const SETTINGS_KEY = "TIME_TRACKING_BILLING_SETTINGS";
const RATES_KEY = "TIME_TRACKING_TAX_RATES";
const CLIENT_KEY = "TIME_TRACKING_CLIENT_BILLING";

/** Who we are on an invoice, and what's still missing. */
export const useBillingSettings = (workspaceSlug: string) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView ? `${SETTINGS_KEY}_${workspaceSlug}` : null, () => billingService.settings(workspaceSlug));
};

export const useTaxRates = (workspaceSlug: string) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView ? `${RATES_KEY}_${workspaceSlug}` : null, () => billingService.taxRates(workspaceSlug));
};

export const useClientBilling = (workspaceSlug: string, clientId: string | undefined) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView && clientId ? `${CLIENT_KEY}_${clientId}` : null, () =>
    billingService.client(workspaceSlug, clientId ?? "")
  );
};

/** How many days this client has to pay, theirs or ours. */
export const usePaymentDays = (workspaceSlug: string, clientId: string): number | undefined => {
  const { data: settings } = useBillingSettings(workspaceSlug);
  const { data: client } = useClientBilling(workspaceSlug, clientId);
  return client?.payment_days ?? settings?.payment_days ?? undefined;
};
