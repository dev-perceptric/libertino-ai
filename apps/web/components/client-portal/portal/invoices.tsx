/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { ReceiptOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { PageHead } from "@/components/core/page-title";
import { PortalPaymentPlans } from "@/components/payments/client/payment-plans";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// local imports
import { usePortal } from "./context";
import { PortalHeader } from "./header";
import { PortalInvoiceList, portalInvoiceService } from "./invoice-row";
import { PortalListLoader, PortalLoadError } from "./load-states";

const INVOICES_PER_PAGE = 50;

/** Everything the agency billed this client, the newest first. */
export function PortalInvoices() {
  // hooks
  const { slug, portal, preview } = usePortal();
  const { t } = useTranslation();
  const { list, error, isLoadingMore, loadMore, reload } = usePagedList(
    `PORTAL_INVOICES_${slug}_${preview ?? ""}`,
    (offset, limit) => portalInvoiceService.invoices(slug, { offset, limit, preview }),
    { pageSize: INVOICES_PER_PAGE }
  );

  const renderContent = () => {
    if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
    if (!list.results.length)
      return (
        <EmptyStateCompact
          assetKey="estimate"
          title={t("portal_invoices.empty_title")}
          description={t("portal_invoices.empty_description", { name: portal.name })}
          rootClassName="py-10"
        />
      );
    return (
      <div className="flex flex-col items-start gap-3">
        <PortalInvoiceList invoices={list.results} />
        {list.results.length < list.total && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time.report.show_more")}
            loading={isLoadingMore}
            onClick={loadMore}
          />
        )}
      </div>
    );
  };

  return (
    <>
      <PageHead title={`${portal.name} - ${t("portal_invoices.title")}`} />
      <PortalHeader icon={<ReceiptOutline className="size-4 text-tertiary" />} label={t("portal_invoices.title")} />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-6">
        <div className="flex flex-col gap-8">
          {renderContent()}
          <PortalPaymentPlans />
        </div>
      </div>
    </>
  );
}
