/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { InvoiceLinkPage } from "@/components/client-portal/portal/invoice-link-page";
import type { Route } from "./+types/page";

export default function PortalInvoiceLinkPage({ params }: Route.ComponentProps) {
  return <InvoiceLinkPage key={params.token} slug={params.workspaceSlug} token={params.token} />;
}

// Whoever has the address reads the invoice, so no search engine keeps it and no other site gets it
export const meta: Route.MetaFunction = () => [
  { name: "robots", content: "noindex, nofollow" },
  { name: "referrer", content: "no-referrer" },
];
