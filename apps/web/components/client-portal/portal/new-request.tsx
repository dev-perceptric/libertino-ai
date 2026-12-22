/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { WorkItemsOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { PageHead } from "@/components/core/page-title";
// local imports
import { usePortal } from "./context";
import { PortalHeader } from "./header";
import { PortalRequestWizard } from "./request-wizard";

export function PortalNewRequest() {
  // hooks
  const { portal, preview, getPath } = usePortal();
  const { t } = useTranslation();
  // derived values
  const canAsk = !preview && portal.companies.some((company) => company.request_types.length > 0);

  return (
    <>
      <PageHead title={`${portal.name} - ${t("client_portal.request.new")}`} />
      <PortalHeader
        icon={<WorkItemsOutline className="size-4 text-tertiary" />}
        label={t("client_portal.requests.title")}
        href={getPath("requests")}
        current={t("client_portal.request.new")}
      />
      {canAsk ? (
        <PortalRequestWizard />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
          <EmptyStateCompact
            assetKey="work-item"
            title={t("client_portal.request.unavailable_title")}
            description={
              preview
                ? t("client_portal.request.preview_description")
                : t("client_portal.request.unavailable_description", { portal: portal.name })
            }
            rootClassName="py-10"
          />
        </div>
      )}
    </>
  );
}
