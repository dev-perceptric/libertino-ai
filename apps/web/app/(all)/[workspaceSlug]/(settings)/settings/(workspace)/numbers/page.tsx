/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { NumbersPage } from "@/components/number-series/numbers-page";
import type { Route } from "./+types/page";

export default function NumbersSettingsPage({ params }: Route.ComponentProps) {
  return <NumbersPage workspaceSlug={params.workspaceSlug} />;
}
