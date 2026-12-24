/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { INVOICE_KEY, useInvoiceAccess } from "@/hooks/use-invoices";
// services
import type { TInvoiceFilters } from "@/services/invoice.service";
import { WhoOwesService } from "@/services/who-owes.service";

export const whoOwesService = new WhoOwesService();

const POLL_WHILE_MAKING_MS = 2000;

/** What's open, late and paid, with the same filters as the list. */
export const useInvoiceTotals = (workspaceSlug: string, filters: Omit<TInvoiceFilters, "state" | "age">) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  const { client = "", budget = "", search = "", from = "", to = "" } = filters;
  return useSWR(
    canView ? [INVOICE_KEY, "TOTALS", workspaceSlug, client, budget, search, from, to].join("_") : null,
    () =>
      whoOwesService.totals(workspaceSlug, {
        client: client || undefined,
        budget: budget || undefined,
        search: search || undefined,
        from: from || undefined,
        to: to || undefined,
        today: today(),
      }),
    { keepPreviousData: true }
  );
};

/** A file for the bookkeeper. It asks again until the file is there. */
export const useInvoiceExport = (workspaceSlug: string, exportId: string | undefined) =>
  // Its own start, because saving time doesn't change a file that's being made
  useSWR(exportId ? `INVOICE_EXPORT_${exportId}` : null, () => whoOwesService.export(workspaceSlug, exportId ?? ""), {
    refreshInterval: (data) => (data?.state === "making" ? POLL_WHILE_MAKING_MS : 0),
  });
