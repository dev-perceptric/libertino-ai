/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import type { TInvoice, TInvoicePayments, TPaymentAccount } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { INVOICE_KEY, useInvoiceAccess } from "@/hooks/use-invoices";
import { useReloadHistory } from "@/hooks/use-record-activity";
// services
import { PaymentsService } from "@/services/payments.service";

export const paymentsService = new PaymentsService();

const POLL_WHILE_WAITING_MS = 15_000;

/** What came in on an invoice. A bank payment that's on its way looks again now and then. */
export const useInvoicePayments = (workspaceSlug: string, invoice: Pick<TInvoice, "id" | "kind" | "sent_at">) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  const { mutate: mutateAll } = useSWRConfig();
  const isSent = invoice.kind === "invoice" && Boolean(invoice.sent_at);
  const key = `${INVOICE_KEY}_PAYMENTS_${invoice.id}_${today()}`;
  const payments = useSWR<TInvoicePayments>(
    canView && isSent ? key : null,
    () => paymentsService.payments(workspaceSlug, invoice.id, today()),
    { refreshInterval: (data) => (data?.online.is_open ? POLL_WHILE_WAITING_MS : 0) }
  );
  const { mutate } = payments;
  const reloadHistory = useReloadHistory(workspaceSlug, "invoice", invoice.id);

  const show = useCallback(
    (data: TInvoicePayments) => {
      void mutate(data, { revalidate: false });
      // The invoice, its reminders, the lists and the totals all say what's left
      void mutateAll((other) => typeof other === "string" && other.startsWith("TIME_TRACKING") && other !== key);
      void reloadHistory();
    },
    [mutate, mutateAll, reloadHistory, key]
  );

  return { ...payments, show };
};

/** The Stripe account clients pay to. Only admins can look at it. */
export const usePaymentAccount = (workspaceSlug: string) => {
  const { isOn, isAdmin } = useInvoiceAccess(workspaceSlug);
  return useSWR<TPaymentAccount>(isOn && isAdmin ? `${INVOICE_KEY}_ACCOUNT_${workspaceSlug}` : null, () =>
    paymentsService.account(workspaceSlug)
  );
};
