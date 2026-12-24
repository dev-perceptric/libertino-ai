/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { DeletedItemsPage } from "@/components/deleted-items/deleted-items-page";
import type { Route } from "./+types/page";

export default function DeletedItemsSettingsPage({ params }: Route.ComponentProps) {
  return <DeletedItemsPage workspaceSlug={params.workspaceSlug} />;
}
