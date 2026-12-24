/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
// local imports
import { usePortal } from "./context";
import { PortalInvoiceList, portalInvoiceService } from "./invoice-row";

const MOST = 5;

/** What this client still has to pay, on Home. Nothing when everything is paid. */
export function DueInvoices() {
  // hooks
  const { slug, portal, preview } = usePortal();
  const { t } = useTranslation();
  const { data } = useSWR(
    portal.sections.includes("invoices") ? `PORTAL_INVOICES_DUE_${slug}_${preview ?? ""}` : null,
    () => portalInvoiceService.invoices(slug, { offset: 0, limit: MOST, due: 1, preview })
  );
  if (!data?.results.length) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-body-sm-semibold text-tertiary">{t("portal_invoices.due_title")}</h2>
      <PortalInvoiceList invoices={data.results} />
    </section>
  );
}
