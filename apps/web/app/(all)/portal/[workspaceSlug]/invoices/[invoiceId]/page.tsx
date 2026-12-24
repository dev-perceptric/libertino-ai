/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalInvoicePage } from "@/components/client-portal/portal/invoice-page";
import type { Route } from "./+types/page";

export default function PortalInvoice({ params }: Route.ComponentProps) {
  return <PortalInvoicePage key={params.invoiceId} invoiceId={params.invoiceId} />;
}
