/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
import { useLocation } from "react-router";
// plane imports
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TReportDefinition } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useCanSeeReports, useReport, useReportSources } from "@/hooks/use-reports";
// services
import type { TReportError } from "@/services/reports.service";
// local imports
import { changeDefinition, getReportUrl } from "../helper";
import { BuilderHeader } from "./builder-header";
import { ReportBuilder } from "./report-builder";

const MISSING = 404;

/** A whole report handed over by another page. It isn't in the address, because it can name clients. */
export type THandedReport = { name: string; definition: Partial<TReportDefinition> };

type Props = { workspaceSlug: string; reportId?: string };

/** A saved report, or a new one from the start someone picked. */
export const ReportBuilderPage = observer(function ReportBuilderPage(props: Props) {
  const { workspaceSlug, reportId } = props;
  // hooks
  const { t } = useTranslation();
  const router = useAppRouter();
  const params = useSearchParams();
  const handed = (useLocation().state as { report?: THandedReport } | null)?.report;
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const canView = useCanSeeReports(workspaceSlug);
  const { data: report, error: reportError, mutate: setReport } = useReport(workspaceSlug, reportId);
  const { data: catalog, error: catalogError, mutate: reloadCatalog } = useReportSources(workspaceSlug);
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  // A link to a start that's gone still opens a report
  const sourceKey = handed?.definition.source ?? params.get("source");
  const source = catalog?.sources.find(({ key }) => key === sourceKey) ?? catalog?.sources[0];
  const start = source?.starts.find(({ key }) => key === params.get("start")) ?? source?.starts[0];
  // The server checks what was handed over like any other report
  const started = useMemo(
    () =>
      source && start && handed?.definition.source === source.key
        ? changeDefinition(source, start.definition, handed.definition)
        : start?.definition,
    [handed, source, start]
  );
  const saved = reportId ? report?.definition : started;
  const isMissing = (reportError as TReportError | undefined)?.status === MISSING;
  const name = report?.name ?? t("reports.new");

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const renderWaiting = () => {
    if (isMissing)
      return (
        <EmptyStateCompact
          title={t("reports.missing.title")}
          description={t("reports.missing.description")}
          actions={[
            {
              label: t("reports.missing.action"),
              variant: "primary",
              onClick: () => router.push(getReportUrl(workspaceSlug)),
            },
          ]}
          rootClassName="py-16"
        />
      );
    if (reportError || catalogError)
      return (
        <PortalLoadError
          onRetry={() => {
            void setReport();
            void reloadCatalog();
          }}
        />
      );
    return <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={reportId && !report ? t("reports.title") : name} />
      {catalog && saved ? (
        <ReportBuilder
          workspaceSlug={workspaceSlug}
          catalog={catalog}
          isAdmin={isAdmin}
          report={report}
          startName={handed?.name ?? (start ? t(`reports.start.${start.key}`) : t("reports.new"))}
          saved={saved}
          onSaved={(next) => void setReport(next, { revalidate: false })}
        />
      ) : (
        <>
          <BuilderHeader workspaceSlug={workspaceSlug} />
          <ContentWrapper>
            <div className="px-page-x py-6">{renderWaiting()}</div>
          </ContentWrapper>
        </>
      )}
    </>
  );
});
