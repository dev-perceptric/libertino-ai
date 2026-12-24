/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useNumberSeries } from "@/hooks/use-number-series";
// local imports
import { SeriesForm } from "./series-form";

/** How invoices and other documents are numbered. */
export const NumbersPage = observer(function NumbersPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data: allSeries, error, mutate, year } = useNumberSeries(workspaceSlug, isAdmin);
  const { t } = useTranslation();

  const renderSeries = () => {
    if (!allSeries) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (allSeries.length === 0)
      return <EmptyStateCompact assetKey="invoice" title={t("number_series.empty")} rootClassName="py-10" />;
    return allSeries.map((series) => (
      <SeriesForm
        key={series.id}
        workspaceSlug={workspaceSlug}
        year={year}
        series={series}
        onSaved={(saved) => void mutate(saved, { revalidate: false })}
      />
    ));
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="numbers" description={t("number_series.description")}>
      {renderSeries()}
    </WorkspaceSettingsPageFrame>
  );
});
