/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ApprovalsPage } from "@/components/approvals/approvals-page";
import type { Route } from "./+types/page";

export default function WorkspaceApprovalsPage({ params }: Route.ComponentProps) {
  return <ApprovalsPage workspaceSlug={params.workspaceSlug} />;
}
