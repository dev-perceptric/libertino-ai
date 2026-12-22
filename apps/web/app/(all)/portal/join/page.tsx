/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalJoin } from "@/components/client-portal/portal/join";
import type { Route } from "./+types/page";

export default function PortalJoinPage({ params }: Route.ComponentProps) {
  return <PortalJoin slug={params.workspaceSlug} />;
}

export const meta: Route.MetaFunction = () => [{ name: "robots", content: "noindex, nofollow" }];
