/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { WorkingHoursPage } from "@/components/working-hours/working-hours-page";
import type { Route } from "./+types/page";

export default function WorkingHoursSettingsPage({ params }: Route.ComponentProps) {
  return <WorkingHoursPage workspaceSlug={params.workspaceSlug} />;
}
