/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ModuleGate } from "@/components/module-switches/module-gate";
import { WeekReviewPage } from "@/components/week-review/week-review";
import type { Route } from "./+types/page";

export default function WorkspaceTimeWeekPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="time">
      {/* Another week starts with no notes and nothing marked */}
      <WeekReviewPage key={params.weekId} workspaceSlug={params.workspaceSlug} weekId={params.weekId} />
    </ModuleGate>
  );
}
