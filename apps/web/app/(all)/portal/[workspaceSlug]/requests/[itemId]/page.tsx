/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalItemDetail } from "@/components/client-portal/portal/item-detail";
import type { Route } from "./+types/page";

export default function PortalItemPage({ params }: Route.ComponentProps) {
  return <PortalItemDetail key={params.itemId} itemId={params.itemId} />;
}
