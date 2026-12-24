/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { Totals } from "@/components/who-owes/totals";
// hooks
import { useInvoices } from "@/hooks/use-invoices";
// local imports
import { InvoiceTable } from "./invoice-table";
import { NewInvoiceWizard } from "./new-invoice-wizard";

/** The invoices of one client, with a button for another. */
export function ClientInvoices(props: { workspaceSlug: string; clientId: string; isArchived: boolean }) {
  const { workspaceSlug, clientId, isArchived } = props;
  // states
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  // hooks
  const { list, error, isLoadingMore, loadMore, reload } = useInvoices(workspaceSlug, { client: clientId });
  const { t } = useTranslation();

  const renderList = () => {
    if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
    if (!list.results.length)
      return <p className="text-body-xs-regular text-tertiary">{t("billing_settings.client.no_invoices")}</p>;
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
  };

  return (
    <section className="flex flex-col gap-3" aria-label={t("billing_settings.client.invoices")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-body-sm-semibold text-primary">{t("billing_settings.client.invoices")}</h3>
        {!isArchived && (
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("invoices.new")}
            onClick={() => setIsWizardOpen(true)}
          />
        )}
      </div>
      <Totals workspaceSlug={workspaceSlug} filters={{ client: clientId }} />
      {renderList()}
      <NewInvoiceWizard
        workspaceSlug={workspaceSlug}
        from={{ client: clientId }}
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
      />
    </section>
  );
}
