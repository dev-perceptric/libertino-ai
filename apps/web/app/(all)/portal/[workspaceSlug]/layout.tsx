/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Outlet } from "react-router";
// components
import { PortalRoot } from "@/components/client-portal/portal/root";
import type { Route } from "./+types/layout";

export default function PortalLayout({ params }: Route.ComponentProps) {
  return (
    <PortalRoot slug={params.workspaceSlug}>
      <Outlet />
    </PortalRoot>
  );
}

export const meta: Route.MetaFunction = () => [{ name: "robots", content: "noindex, nofollow" }];
