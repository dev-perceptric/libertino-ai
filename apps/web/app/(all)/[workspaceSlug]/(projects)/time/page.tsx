/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { TimePage } from "@/components/time-tracking/time-page";
import type { Route } from "./+types/page";

export default function WorkspaceTimePage({ params }: Route.ComponentProps) {
  return <TimePage workspaceSlug={params.workspaceSlug} />;
}
