/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { PortalLookForm } from "@/components/client-portal/team/portal-look-form";
import { RequestTypes } from "@/components/client-portal/team/request-types";
import { PageHead } from "@/components/core/page-title";
import { ModuleGate } from "@/components/module-switches/module-gate";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
import { SettingsHeading } from "@/components/settings/heading";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import type { Route } from "./+types/page";
import { ClientPortalWorkspaceSettingsHeader } from "./header";

const clientsService = new ClientsService();

function ClientPortalSettingsPage({ params }: Route.ComponentProps) {
  // router
  const { workspaceSlug } = params;
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const canLoad = useIsModuleOn(workspaceSlug, "clients") && isAdmin;
  const pageTitle = currentWorkspace?.name
    ? `${currentWorkspace.name} - ${t("client_portal.settings.title")}`
    : undefined;

  const {
    data: settings,
    error,
    mutate,
  } = useSWR(canLoad ? `PORTAL_SETTINGS_${workspaceSlug}` : null, () => clientsService.portalSettings(workspaceSlug), {
    // Coming back to the tab must not replace what's being typed
    revalidateOnFocus: false,
  });

  if (workspaceUserInfo && !isAdmin) return <NotAuthorizedView section="settings" className="h-auto" />;

  return (
    <ModuleGate workspaceSlug={workspaceSlug} module="clients">
      <SettingsContentWrapper header={<ClientPortalWorkspaceSettingsHeader />}>
        <PageHead title={pageTitle} />
        <div className="flex w-full flex-col gap-10">
          <section className="flex flex-col gap-6">
            <SettingsHeading
              title={t("client_portal.settings.title")}
              description={t("client_portal.settings.description")}
            />
            {settings ? (
              <PortalLookForm
                workspaceSlug={workspaceSlug}
                settings={settings}
                onSaved={(saved) => void mutate(saved, { revalidate: false })}
              />
            ) : error ? (
              <PortalLoadError onRetry={() => void mutate()} />
            ) : (
              <PortalListLoader />
            )}
          </section>
          <div className="w-full border-t border-subtle" />
          {isAdmin && <RequestTypes workspaceSlug={workspaceSlug} />}
        </div>
      </SettingsContentWrapper>
    </ModuleGate>
  );
}

export default observer(ClientPortalSettingsPage);
