/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ClientReportsPage } from "@/components/client-reports/reports-list";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function ClientReportsListPage({ params }: Route.ComponentProps) {
  const { workspaceSlug } = params;
  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="reports">
      <ClientReportsPage workspaceSlug={workspaceSlug} />
    </ModuleGate>
  );
}
