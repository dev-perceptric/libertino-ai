/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalBudgetPage } from "@/components/client-portal/portal/budget-page";
import type { Route } from "./+types/page";

export default function PortalBudget({ params }: Route.ComponentProps) {
  return <PortalBudgetPage key={params.budgetId} budgetId={params.budgetId} />;
}
