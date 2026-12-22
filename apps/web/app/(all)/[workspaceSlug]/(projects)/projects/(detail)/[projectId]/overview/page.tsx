/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ProjectOverviewPage } from "@/components/project-overview/overview-page";
import type { Route } from "./+types/page";

export default function ProjectOverviewRoute({ params }: Route.ComponentProps) {
  return (
    <ProjectOverviewPage key={params.projectId} workspaceSlug={params.workspaceSlug} projectId={params.projectId} />
  );
}
