/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ModuleGate } from "@/components/module-switches/module-gate";
import { AccountPage } from "@/components/payments/account/account-page";
import type { Route } from "./+types/page";

export default function OnlinePaymentsSettingsPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="billing">
      <AccountPage workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
