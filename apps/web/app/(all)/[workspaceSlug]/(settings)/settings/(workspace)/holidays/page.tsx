/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { HolidaysPage } from "@/components/working-hours/holidays-page";
import type { Route } from "./+types/page";

export default function HolidaysSettingsPage({ params }: Route.ComponentProps) {
  return <HolidaysPage workspaceSlug={params.workspaceSlug} />;
}
