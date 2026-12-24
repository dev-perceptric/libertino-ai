/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ProposalLinkPage } from "@/components/proposals/answer/link-page";
import type { Route } from "./+types/page";

export default function PortalProposalLinkPage({ params }: Route.ComponentProps) {
  return <ProposalLinkPage key={params.token} slug={params.workspaceSlug} token={params.token} />;
}

// Whoever has the address can read the proposal, so no search engine keeps it and no other site gets it
export const meta: Route.MetaFunction = () => [
  { name: "robots", content: "noindex, nofollow" },
  { name: "referrer", content: "no-referrer" },
];
