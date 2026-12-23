/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ModuleGate } from "@/components/module-switches/module-gate";
import { TimeOffPage } from "@/components/time-off/time-off-page";
import type { Route } from "./+types/page";

export default function WorkspaceTimeOffPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="time_off">
      <TimeOffPage workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
