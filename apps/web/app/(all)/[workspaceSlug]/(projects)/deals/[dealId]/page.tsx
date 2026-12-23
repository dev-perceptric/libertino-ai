/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// components
import { DealPage } from "@/components/deals/deal-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
// local imports
import type { Route } from "./+types/page";

export default function DealRoute({ params }: Route.ComponentProps) {
  // Each deal starts fresh, without another one's half-typed steps
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="sales">
      <DealPage key={params.dealId} workspaceSlug={params.workspaceSlug} dealId={params.dealId} />
    </ModuleGate>
  );
}
