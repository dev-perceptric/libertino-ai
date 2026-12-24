/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// components
import { ContactsPage } from "@/components/contacts/contacts-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
// local imports
import type { Route } from "./+types/page";

export default function ContactsRoute({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="clients">
      <ContactsPage workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
