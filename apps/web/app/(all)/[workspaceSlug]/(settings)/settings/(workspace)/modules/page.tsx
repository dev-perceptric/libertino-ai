/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ModulesPage } from "@/components/module-switches/modules-page";
import type { Route } from "./+types/page";

export default function ModulesSettingsPage({ params }: Route.ComponentProps) {
  return <ModulesPage workspaceSlug={params.workspaceSlug} />;
}
