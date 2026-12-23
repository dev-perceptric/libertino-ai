/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useInvoices } from "@/hooks/use-invoices";
// local imports
import { InvoiceTable } from "./invoice-table";

/** The invoices with something of this budget on them. */
export function BudgetInvoices(props: { workspaceSlug: string; budgetId: string }) {
  const { workspaceSlug, budgetId } = props;
  // hooks
  const { list, error, isLoadingMore, loadMore, reload } = useInvoices(workspaceSlug, { budget: budgetId });
  const { t } = useTranslation();

  if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
  if (!list.results.length) return <p className="text-body-sm-regular text-tertiary">{t("invoices.budget.empty")}</p>;
  return (
    <InvoiceTable
      workspaceSlug={workspaceSlug}
      invoices={list.results}
      total={list.total}
      hasClient={false}
      isLoadingMore={isLoadingMore}
      onLoadMore={loadMore}
    />
  );
}
