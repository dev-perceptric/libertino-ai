/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import type { TInvoice } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { INVOICE_KEY, useInvoiceAccess } from "@/hooks/use-invoices";
// services
import { RemindersService } from "@/services/reminders.service";

export const remindersService = new RemindersService();

export const useReminderPlans = (workspaceSlug: string) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView ? `${INVOICE_KEY}_REMINDER_PLANS_${workspaceSlug}` : null, () =>
    remindersService.plans(workspaceSlug)
  );
};

export const useClientReminders = (workspaceSlug: string, clientId: string) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(canView ? `${INVOICE_KEY}_CLIENT_REMINDERS_${clientId}` : null, () =>
    remindersService.client(workspaceSlug, clientId)
  );
};

/** What goes out about an invoice, and what went out. */
export const useInvoiceReminders = (workspaceSlug: string, invoice: Pick<TInvoice, "id" | "kind">) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(
    canView && invoice.kind === "invoice" ? `${INVOICE_KEY}_REMINDERS_${invoice.id}_${today()}` : null,
    () => remindersService.invoice(workspaceSlug, invoice.id, { today: today() })
  );
};

/** What would be planned for a draft that goes out with these dates. */
export const useReminderPreview = (
  workspaceSlug: string,
  invoice: Pick<TInvoice, "id" | "kind">,
  date: string,
  dueDate: string | null
) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(
    canView && invoice.kind === "invoice"
      ? `${INVOICE_KEY}_REMINDER_PREVIEW_${invoice.id}_${date}_${dueDate ?? ""}`
      : null,
    () => remindersService.invoice(workspaceSlug, invoice.id, { date, due_date: dueDate ?? undefined, today: today() }),
    { keepPreviousData: true }
  );
};

/** Reminders that go out once someone says so. */
export const useWaitingReminders = (workspaceSlug: string) => {
  const { isOn, seesAll } = useInvoiceAccess(workspaceSlug);
  return useSWR(isOn && seesAll ? `${INVOICE_KEY}_WAITING_REMINDERS_${workspaceSlug}` : null, () =>
    remindersService.waiting(workspaceSlug)
  );
};
