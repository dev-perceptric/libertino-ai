/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useInvoices } from "@/hooks/use-invoices";
// local imports
import { InvoiceTable } from "./invoice-table";

type Props = {
  workspaceSlug: string;
  budgetId: string;
  /** Asks what to bill */
  onMake: () => void;
};

/** The invoices with something of this budget on them. */
export function BudgetInvoices(props: Props) {
  const { workspaceSlug, budgetId, onMake } = props;
  // hooks
  const { list, error, isLoadingMore, loadMore, reload } = useInvoices(workspaceSlug, { budget: budgetId });
  const { t } = useTranslation();

  if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
  return (
    <div className="flex flex-col items-start gap-4">
      {!list.results.length && <p className="text-body-sm-regular text-tertiary">{t("invoices.budget.empty")}</p>}
      <Button variant="secondary" size="lg" stretch="auto" label={t("invoices.budget.make")} onClick={onMake} />
      {list.results.length > 0 && (
        <div className="w-full">
          <InvoiceTable
            workspaceSlug={workspaceSlug}
            invoices={list.results}
            total={list.total}
            hasClient={false}
            isLoadingMore={isLoadingMore}
            onLoadMore={loadMore}
          />
        </div>
      )}
    </div>
  );
}
