/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { BudgetsPage } from "@/components/budgets/budgets-page";
import type { Route } from "./+types/page";

export default function WorkspaceBudgetsPage({ params }: Route.ComponentProps) {
  return <BudgetsPage workspaceSlug={params.workspaceSlug} />;
}
