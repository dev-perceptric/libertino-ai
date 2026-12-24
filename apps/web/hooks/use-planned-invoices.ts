/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import type { TBudgetLine } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { INVOICE_KEY, useInvoiceAccess } from "@/hooks/use-invoices";
// services
import { PlannedInvoicesService } from "@/services/planned-invoices.service";

export const plannedInvoicesService = new PlannedInvoicesService();

/** When a retainer makes its invoices, and what's invoiced for each period. */
export const useRetainerInvoicing = (workspaceSlug: string, budgetId: string | undefined) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView && budgetId ? `${INVOICE_KEY}_INVOICING_${budgetId}_${today()}` : null, () =>
    plannedInvoicesService.invoicing(workspaceSlug, budgetId ?? "", today())
  );
};

/** The parts of a fixed price. A new price asks again if they still add up. */
export const usePaymentPlan = (
  workspaceSlug: string,
  budgetId: string,
  { id, total }: Pick<TBudgetLine, "id" | "total">
) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView ? `${INVOICE_KEY}_PAYMENT_PLAN_${id}_${total ?? ""}` : null, () =>
    plannedInvoicesService.plan(workspaceSlug, budgetId, id)
  );
};
