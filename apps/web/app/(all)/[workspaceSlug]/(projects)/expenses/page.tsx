/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ExpensesPage } from "@/components/expenses/expenses-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function WorkspaceExpensesPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="budgets">
      <ExpensesPage key={params.workspaceSlug} workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
