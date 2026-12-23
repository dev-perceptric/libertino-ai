/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ClientDetail } from "@/components/client-portal/team/client-detail";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

/** A client with its tab for invoices open. Whatever is still missing on an invoice links to it. */
export default function ClientBillingPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="billing">
      <ClientDetail
        key={params.clientId}
        workspaceSlug={params.workspaceSlug}
        clientId={params.clientId}
        startsOn="billing"
      />
    </ModuleGate>
  );
}
