/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo } from "react";
import useSWR from "swr";
// plane imports
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { InLanguage, useTranslation } from "@plane/i18n";
import type { TPortalInvoice } from "@plane/types";
// components
import { PageHead } from "@/components/core/page-title";
import { getIntlLocale } from "@/components/time-tracking/helper";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
// local imports
import { portalInvoiceService, useInvoiceName } from "./invoice-row";
import { PortalInvoiceView } from "./invoice-view";
import { PortalListLoader, PortalLoadError } from "./load-states";
import { usePortalAccent } from "./use-portal-accent";

const NOT_FOUND = 404;

type TInvoiceProps = { invoice: TPortalInvoice; source: TInvoiceSource; onChange: () => void };

/** The invoice with everything around it. It has to be inside `InLanguage`. */
function LinkedInvoice({ invoice, source, onChange }: TInvoiceProps) {
  const { language } = invoice.content;
  // hooks
  const getName = useInvoiceName();

  // So a screen reader and the browser's own translation know what language this is
  useEffect(() => {
    const root = document.documentElement;
    const before = root.lang;
    root.lang = getIntlLocale(language);
    return () => {
      root.lang = before;
    };
  }, [language]);

  return (
    <>
      <PageHead title={getName(invoice)} />
      <PortalInvoiceView invoice={invoice} source={source} onChange={onChange} />
    </>
  );
}

/** One invoice for whoever has its link. It works without an account, and shows nothing else of the portal. */
export function InvoiceLinkPage({ slug, token }: { slug: string; token: string }) {
  // hooks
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

  const waiting = (
    <div className="mx-auto w-full max-w-4xl">
      <PageHead title={t("portal_invoices.title")} />
      {error && !data ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}
    </div>
  );

  return (
    <main className="size-full overflow-y-auto bg-canvas px-4 py-6 sm:px-6 sm:py-10">
      {data ? (
        // Whoever opens it can be new here, so it reads like the PDF and the email they got
        <InLanguage language={data.content.language} fallback={waiting}>
          <LinkedInvoice invoice={data} source={source} onChange={() => void mutate()} />
        </InLanguage>
      ) : (
        waiting
      )}
    </main>
  );
}
