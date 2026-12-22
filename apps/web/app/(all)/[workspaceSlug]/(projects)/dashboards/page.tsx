/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { DashboardsPage } from "@/components/dashboards/dashboards-page";
import type { Route } from "./+types/page";

export default function WorkspaceDashboardsPage({ params }: Route.ComponentProps) {
  return <DashboardsPage workspaceSlug={params.workspaceSlug} />;
}
