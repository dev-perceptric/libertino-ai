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
import { useWorkspace } from "@/hooks/store/use-workspace";
// local imports
import type { Route } from "./+types/page";
import { AutomationsWorkspaceSettingsHeader } from "./header";

function AutomationsSettingsPage({ params }: Route.ComponentProps) {
  // router
  const { workspaceSlug } = params;
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { currentWorkspace } = useWorkspace();
  // derived values
  const title = t("automation_rules.title");

  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="automations">
      <SettingsContentWrapper header={<AutomationsWorkspaceSettingsHeader />}>
        <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${title}` : undefined} />
        <RulesPage workspaceSlug={workspaceSlug} />
      </SettingsContentWrapper>
    </ModuleGate>
  );
}

export default observer(AutomationsSettingsPage);
