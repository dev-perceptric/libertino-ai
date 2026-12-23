/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalDocumentPage } from "@/components/client-portal/portal/document-page";
import type { Route } from "./+types/page";

export default function PortalDocument({ params }: Route.ComponentProps) {
  return <PortalDocumentPage key={params.documentId} documentId={params.documentId} />;
}
