/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ClientDetail } from "@/components/client-portal/team/client-detail";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function ClientPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="clients">
      <ClientDetail key={params.clientId} workspaceSlug={params.workspaceSlug} clientId={params.clientId} />
    </ModuleGate>
  );
}
