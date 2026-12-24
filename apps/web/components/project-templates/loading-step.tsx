/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
// services
import type { TTemplateError } from "@/services/project-templates.service";

const FORBIDDEN = 403;

/** The first question of a wizard that has to look at the project before it can ask. */
export const useLoadingStep = (title: string, error: TTemplateError | undefined, onRetry: () => void): TWizardStep => {
  // plane hooks
  const { t } = useTranslation();

  if (!error) return { id: "loading", title, isBusy: true, content: <PortalListLoader /> };
  const isForbidden = error.status === FORBIDDEN;
  return {
    id: "error",
    title,
    isBusy: true,
    content: (
      <div role="alert">
        <EmptyStateCompact
          assetKey="invalid-link"
          align="start"
          title={t(isForbidden ? "project_templates.admins_only" : "project_templates.load_failed")}
          actions={
            isForbidden
              ? undefined
              : [{ label: t("client_portal.common.retry"), variant: "secondary", onClick: onRetry }]
          }
          rootClassName="justify-start py-4"
        />
      </div>
    ),
  };
};
