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
import { PageHead } from "@/components/core/page-title";
import { DocumentStyleForm } from "@/components/documents/document-style-form";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
import { SettingsHeading } from "@/components/settings/heading";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
// services
import { DocumentService } from "@/services/document.service";
// local imports
import type { Route } from "./+types/page";
import { DocumentsWorkspaceSettingsHeader } from "./header";

const documentService = new DocumentService();

function DocumentsSettingsPage({ params }: Route.ComponentProps) {
  // router
  const { workspaceSlug } = params;
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const pageTitle = currentWorkspace?.name ? `${currentWorkspace.name} - ${t("documents.settings.title")}` : undefined;

  const {
    data: style,
    error,
    mutate,
  } = useSWR(isAdmin ? `DOCUMENT_STYLE_${workspaceSlug}` : null, () => documentService.style(workspaceSlug), {
    // Coming back to the tab must not replace what's being typed
    revalidateOnFocus: false,
  });

  if (workspaceUserInfo && !isAdmin) return <NotAuthorizedView section="settings" className="h-auto" />;

  return (
    <SettingsContentWrapper header={<DocumentsWorkspaceSettingsHeader />} hugging>
      <PageHead title={pageTitle} />
      <div className="mx-auto flex w-full max-w-280 flex-col gap-6">
        <SettingsHeading title={t("documents.settings.title")} description={t("documents.settings.description")} />
        {style ? (
          <DocumentStyleForm
            workspaceSlug={workspaceSlug}
            style={style}
            onSaved={(saved) => void mutate(saved, { revalidate: false })}
          />
        ) : error ? (
          <PortalLoadError onRetry={() => void mutate()} />
        ) : (
          <PortalListLoader />
        )}
      </div>
    </SettingsContentWrapper>
  );
}

export default observer(DocumentsSettingsPage);
