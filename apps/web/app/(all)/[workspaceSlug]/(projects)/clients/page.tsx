/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ClientsList } from "@/components/client-portal/team/clients-list";
import type { Route } from "./+types/page";

export default function ClientsPage({ params }: Route.ComponentProps) {
  return <ClientsList workspaceSlug={params.workspaceSlug} />;
}
