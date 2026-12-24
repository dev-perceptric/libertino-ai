/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { InvoicesPage } from "@/components/invoices/invoices-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function WorkspaceInvoicesPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="billing">
      <InvoicesPage workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
