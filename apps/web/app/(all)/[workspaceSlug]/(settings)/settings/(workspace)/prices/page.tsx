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
import { KindsOfWork } from "@/components/budgets/prices/kinds-of-work";
import { RateCards } from "@/components/budgets/prices/rate-cards";
import { PageHead } from "@/components/core/page-title";
import { ModuleGate } from "@/components/module-switches/module-gate";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useMoneyAccess } from "@/hooks/use-money-access";
// local imports
import type { Route } from "./+types/page";
import { PricesWorkspaceSettingsHeader } from "./header";

const PricesSettings = observer(function PricesSettings({ workspaceSlug }: { workspaceSlug: string }) {
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  const { seesAll } = useMoneyAccess(workspaceSlug);

  if (workspaceUserInfo && !seesAll) return <NotAuthorizedView section="settings" className="h-auto" />;

  return (
    <SettingsContentWrapper header={<PricesWorkspaceSettingsHeader />}>
      <PageHead
        title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("budgets.prices.title")}` : undefined}
      />
      <div className="flex w-full flex-col gap-10">
        <RateCards workspaceSlug={workspaceSlug} />
        <div className="w-full border-t border-subtle" />
        <KindsOfWork workspaceSlug={workspaceSlug} currency={currentWorkspace?.currency ?? "USD"} />
      </div>
    </SettingsContentWrapper>
  );
});

export default function PricesSettingsPage({ params }: Route.ComponentProps) {
  return (
    <ModuleGate workspaceSlug={params.workspaceSlug} module="budgets">
      <PricesSettings workspaceSlug={params.workspaceSlug} />
    </ModuleGate>
  );
}
