/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { ModuleGate } from "@/components/module-switches/module-gate";
import { RulesPage } from "@/components/automation-rules/rules-page";
import { PageHead } from "@/components/core/page-title";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
// hooks
import { useProject } from "@/hooks/store/use-project";
// local imports
import type { Route } from "./+types/page";
import { AutomationRulesProjectSettingsHeader } from "./header";

function ProjectAutomationRulesPage({ params }: Route.ComponentProps) {
  // router
  const { workspaceSlug, projectId } = params;
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { getProjectById } = useProject();
  // derived values
  const project = getProjectById(projectId);
  const title = t("automation_rules.project_title");

  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="automations">
      <SettingsContentWrapper header={<AutomationRulesProjectSettingsHeader />}>
        <PageHead title={project?.name ? `${project.name} - ${title}` : undefined} />
        <RulesPage workspaceSlug={workspaceSlug} projectId={projectId} />
      </SettingsContentWrapper>
    </ModuleGate>
  );
}

export default observer(ProjectAutomationRulesPage);
