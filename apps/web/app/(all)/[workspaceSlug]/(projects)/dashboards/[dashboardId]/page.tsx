/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { DashboardsPage } from "@/components/dashboards/dashboards-page";
import type { Route } from "./+types/page";

export default function WorkspaceDashboardPage({ params }: Route.ComponentProps) {
  // Each dashboard starts fresh, without another one's unsaved changes
  return (
    <DashboardsPage key={params.dashboardId} workspaceSlug={params.workspaceSlug} dashboardId={params.dashboardId} />
  );
}
