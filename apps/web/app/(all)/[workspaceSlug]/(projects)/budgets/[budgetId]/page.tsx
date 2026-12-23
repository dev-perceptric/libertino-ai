/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { BudgetPage } from "@/components/budgets/budget-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function WorkspaceBudgetPage({ params }: Route.ComponentProps) {
  // Each budget starts fresh, without another one's half-typed lines
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="budgets">
      <BudgetPage key={params.budgetId} workspaceSlug={params.workspaceSlug} budgetId={params.budgetId} />
    </ModuleGate>
  );
}
