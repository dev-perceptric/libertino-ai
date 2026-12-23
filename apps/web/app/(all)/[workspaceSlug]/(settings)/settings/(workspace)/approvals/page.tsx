/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ApprovalSettingsPage } from "@/components/approvals/approval-settings-page";
import type { Route } from "./+types/page";

export default function ApprovalsSettingsPage({ params }: Route.ComponentProps) {
  return <ApprovalSettingsPage workspaceSlug={params.workspaceSlug} />;
}
