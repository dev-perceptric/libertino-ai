/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import Link from "next/link";
import useSWR from "swr";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { ReceiptOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalInvoice } from "@plane/types";
// components
import { PageHead } from "@/components/core/page-title";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
// local imports
import { usePortal } from "./context";
import { PortalHeader } from "./header";
import { portalInvoiceService, useInvoiceName } from "./invoice-row";
import { PortalInvoiceView } from "./invoice-view";
import { PortalListLoader, PortalLoadError } from "./load-states";

const NOT_FOUND = 404;

/** One invoice in the portal. */
export function PortalInvoicePage({ invoiceId }: { invoiceId: string }) {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const getName = useInvoiceName();
  const { t } = useTranslation();
  const source = useMemo<TInvoiceSource>(() => ({ slug, invoiceId, preview }), [slug, invoiceId, preview]);
  const { data, error, mutate } = useSWR<TPortalInvoice, { status?: number } | undefined>(
    `PORTAL_INVOICE_${invoiceId}_${preview ?? ""}`,
    () => portalInvoiceService.invoice(source),
    { shouldRetryOnError: (problem) => problem?.status !== NOT_FOUND }
  );
  // derived values
  const isGone = error?.status === NOT_FOUND;
  const invoice = isGone ? undefined : data;

  const renderContent = () => {
    if (isGone)
      return (
        <EmptyStateCompact
          assetKey="estimate"
          title={t("portal_invoices.missing_title")}
          description={t("portal_invoices.missing_description")}
          customButton={
            <div className="flex justify-center">
              <AnchorButton
                variant="secondary"
                size="md"
                label={t("portal_invoices.missing_action")}
                render={<Link href={getPath("invoices")} />}
              />
            </div>
          }
          rootClassName="py-10"
        />
      );
    if (invoice)
      return (
        <PortalInvoiceView
          invoice={invoice}
          source={source}
          onChange={() => void mutate()}
          getInvoicePath={(otherId) => getPath(`invoices/${otherId}`)}
        />
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={invoice ? getName(invoice) : `${portal.name} - ${t("portal_invoices.title")}`} />
      <PortalHeader
        icon={<ReceiptOutline className="size-4 text-tertiary" />}
        label={t("portal_invoices.title")}
        href={getPath("invoices")}
        current={invoice && getName(invoice)}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-6">{renderContent()}</div>
    </>
  );
}
