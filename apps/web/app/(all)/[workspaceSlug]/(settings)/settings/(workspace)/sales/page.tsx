/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { LostReasons } from "@/components/deals/settings/lost-reasons";
import { Stages } from "@/components/deals/settings/stages";
import { ModuleGate } from "@/components/module-switches/module-gate";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useReader } from "@/hooks/use-team";
// local imports
import type { Route } from "./+types/page";
import { SalesWorkspaceSettingsHeader } from "./header";

const SalesSettings = observer(function SalesSettings({ workspaceSlug }: { workspaceSlug: string }) {
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  const { isAdmin } = useReader(workspaceSlug);

  if (workspaceUserInfo && !isAdmin) return <NotAuthorizedView section="settings" className="h-auto" />;

  return (
    <SettingsContentWrapper header={<SalesWorkspaceSettingsHeader />}>
      <PageHead
        title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("deals.settings.title")}` : undefined}
      />
      <div className="flex w-full flex-col gap-10">
        <Stages workspaceSlug={workspaceSlug} />
        <div className="w-full border-t border-subtle" />
        <LostReasons workspaceSlug={workspaceSlug} />
      </div>
    </SettingsContentWrapper>
  );
});

export default function SalesSettingsPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="sales">
      <SalesSettings workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
