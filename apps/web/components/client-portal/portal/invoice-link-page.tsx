/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import useSWR from "swr";
// plane imports
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalInvoice } from "@plane/types";
// components
import { PageHead } from "@/components/core/page-title";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
// local imports
import { portalInvoiceService, useInvoiceName } from "./invoice-row";
import { PortalInvoiceView } from "./invoice-view";
import { PortalListLoader, PortalLoadError } from "./load-states";
import { usePortalAccent } from "./use-portal-accent";

const NOT_FOUND = 404;

/** One invoice for whoever has its link. It works without an account, and shows nothing else of the portal. */
export function InvoiceLinkPage({ slug, token }: { slug: string; token: string }) {
  // hooks
  const getName = useInvoiceName();
  const { t } = useTranslation();
  const source = useMemo<TInvoiceSource>(() => ({ slug, token }), [slug, token]);
  const { data, error, mutate } = useSWR<TPortalInvoice, { status?: number } | undefined>(
    `INVOICE_LINK_${token}`,
    () => portalInvoiceService.invoice(source),
    { shouldRetryOnError: (problem) => problem?.status !== NOT_FOUND }
  );
  usePortalAccent(data?.style.accent_color);
  // derived values
  const isGone = error?.status === NOT_FOUND;

  if (isGone)
    return (
      <main className="flex size-full items-center justify-center px-4">
        <PageHead title={t("portal_invoices.link_missing_title")} />
        <EmptyStateDetailed
          align="center"
          assetKey="invalid-link"
          title={t("portal_invoices.link_missing_title")}
          description={t("portal_invoices.link_missing")}
        />
      </main>
    );

  const renderWaiting = () => (error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />);

  return (
    <main className="size-full overflow-y-auto bg-canvas px-4 py-6 sm:px-6 sm:py-10">
      <PageHead title={data ? getName(data) : t("portal_invoices.title")} />
      {data ? (
        <PortalInvoiceView invoice={data} source={source} />
      ) : (
        <div className="mx-auto w-full max-w-4xl">{renderWaiting()}</div>
      )}
    </main>
  );
}
