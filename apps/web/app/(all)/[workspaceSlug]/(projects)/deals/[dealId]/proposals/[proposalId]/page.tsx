/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// components
import { ModuleGate } from "@/components/module-switches/module-gate";
import { ProposalEditorPage } from "@/components/proposals/editor/proposal-editor-page";
// local imports
import type { Route } from "./+types/page";

export default function ProposalRoute({ params }: Route.ComponentProps) {
  // Each version starts fresh, without what was typed in another one
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="sales">
      <ProposalEditorPage
        key={params.proposalId}
        workspaceSlug={params.workspaceSlug}
        dealId={params.dealId}
        proposalId={params.proposalId}
      />
    </ModuleGate>
  );
}
