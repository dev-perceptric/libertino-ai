/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalReportPage } from "@/components/client-portal/portal/report-page";
import type { Route } from "./+types/page";

export default function PortalReport({ params }: Route.ComponentProps) {
  return <PortalReportPage key={params.reportId} reportId={params.reportId} />;
}
