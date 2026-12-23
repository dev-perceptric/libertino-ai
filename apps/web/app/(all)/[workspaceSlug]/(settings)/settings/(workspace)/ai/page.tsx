/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { ModuleGate } from "@/components/module-switches/module-gate";
import { AISettingsRoot } from "@/components/ai/settings/root";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { PageHead } from "@/components/core/page-title";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useAI } from "@/hooks/use-ai";
// local imports
import type { Route } from "./+types/page";
import { AIWorkspaceSettingsHeader } from "./header";

function AISettingsPage({ params }: Route.ComponentProps) {
  // router
  const { workspaceSlug } = params;
  // hooks
  const { t } = useTranslation();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  const { settings, error, mutate } = useAI(workspaceSlug);
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const pageTitle = currentWorkspace?.name
    ? `${currentWorkspace.name} - ${t("ai_assistant.settings.title")}`
    : undefined;

  if (workspaceUserInfo && !isAdmin) return <NotAuthorizedView section="settings" className="h-auto" />;

  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="ai">
      <SettingsContentWrapper header={<AIWorkspaceSettingsHeader />}>
        <PageHead title={pageTitle} />
        {settings?.is_admin ? (
          <AISettingsRoot
            workspaceSlug={workspaceSlug}
            settings={settings}
            onSaved={(saved) => void mutate(saved, { revalidate: false })}
          />
        ) : error ? (
          <PortalLoadError onRetry={() => void mutate()} />
        ) : (
          <PortalListLoader />
        )}
      </SettingsContentWrapper>
    </ModuleGate>
  );
}

export default observer(AISettingsPage);
