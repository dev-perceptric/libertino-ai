/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { TimeSettingsPage } from "@/components/time-settings/time-settings";
import type { Route } from "./+types/page";

export default function WorkspaceTimeSettingsPage({ params }: Route.ComponentProps) {
  return <TimeSettingsPage workspaceSlug={params.workspaceSlug} />;
}
