/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAnswerKey } from "@plane/types";
import { AnswerPage } from "@/components/answers/answer-page";
import { ModuleGate } from "@/components/module-switches/module-gate";
import type { Route } from "./+types/page";

export default function ReportAnswerPage({ params }: Route.ComponentProps) {
  const { workspaceSlug, questionKey } = params;
  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="reports">
      {/* One that doesn't exist is answered with "not here" by the server */}
      <AnswerPage key={questionKey} workspaceSlug={workspaceSlug} questionKey={questionKey as TAnswerKey} />
    </ModuleGate>
  );
}
