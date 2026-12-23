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
import { RulePage } from "@/components/automation-rules/builder/rule-page";
import { PageHead } from "@/components/core/page-title";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
// hooks
import { useAutomationRule } from "@/hooks/use-automation-rules";
// local imports
import { AutomationsWorkspaceSettingsHeader } from "../header";
import type { Route } from "./+types/page";

const NEW = "new";

function AutomationSettingsPage({ params }: Route.ComponentProps) {
  // router
  const { workspaceSlug, automationId } = params;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const isNew = automationId === NEW;
  const { data: rule } = useAutomationRule(workspaceSlug, isNew ? undefined : automationId);
  const name = isNew ? t("automation_rules.builder.new_title") : rule?.name;

  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="automations">
      <SettingsContentWrapper
        hugging
        header={
          <AutomationsWorkspaceSettingsHeader listHref={`/${workspaceSlug}/settings/automations/`} ruleName={name} />
        }
      >
        <PageHead title={name} />
        <RulePage key={automationId} workspaceSlug={workspaceSlug} ruleId={automationId} />
      </SettingsContentWrapper>
    </ModuleGate>
  );
}

export default observer(AutomationSettingsPage);
