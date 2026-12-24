/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ClientReportPage } from "@/components/client-reports/client-report-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function OneClientReportPage({ params }: Route.ComponentProps) {
  const { workspaceSlug, reportId } = params;
  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="reports">
      <ClientReportPage workspaceSlug={workspaceSlug} reportId={reportId} />
    </ModuleGate>
  );
}
