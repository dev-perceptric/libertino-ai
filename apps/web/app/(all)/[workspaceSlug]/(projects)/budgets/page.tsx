/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { BudgetsPage } from "@/components/budgets/budgets-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function WorkspaceBudgetsPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="budgets">
      <BudgetsPage workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
