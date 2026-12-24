/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalProposal } from "@/components/proposals/portal/portal-proposal";
import type { Route } from "./+types/page";

export default function PortalProposalPage({ params }: Route.ComponentProps) {
  return <PortalProposal key={params.proposalId} proposalId={params.proposalId} />;
}
