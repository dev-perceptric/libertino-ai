/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import useSWR from "swr";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline, PagesOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalReport } from "@plane/types";
// components
import { ReportBody } from "@/components/client-reports/report-body";
import { PageHead } from "@/components/core/page-title";
import { usePdf } from "@/components/invoices/helper";
import { useSpanName } from "@/components/reports/span-name";
import { dayOf } from "@/components/time-tracking/helper";
import { WorkspaceLogo } from "@/components/workspace/logo";
// hooks
import { useLightPrint } from "@/hooks/use-light-print";
// local imports
import { usePortal, usePortalItems } from "./context";
import { PortalHeader } from "./header";
import { portalReportService } from "./latest-report";
import { PortalListLoader, PortalLoadError } from "./load-states";

const NOT_FOUND = 404;

/** What the team did in some days, as they published it for this client. */
export function PortalReportPage({ reportId }: { reportId: string }) {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const { t } = useTranslation();
  const getSpanName = useSpanName();
  const { data: items } = usePortalItems();
  const { data, error, mutate } = useSWR<TPortalReport, { status?: number } | undefined>(
    `PORTAL_REPORT_${reportId}_${preview ?? ""}`,
    () => portalReportService.report(slug, reportId, preview),
    { shouldRetryOnError: (problem) => problem?.status !== NOT_FOUND }
  );
  // derived values
  const isGone = error?.status === NOT_FOUND;
  const report = isGone ? undefined : data;
  const name = report && getSpanName(report.content.first_day, report.content.last_day);
  // What's in a report can be private or gone by now, and then it's a name without a link
  const openItems = new Set(items?.map(({ id }) => id));
  const pdf = usePdf(
    () => portalReportService.pdf(slug, reportId, preview),
    `${report?.content.client ?? portal.name} ${name ?? ""}`.trim()
  );
  useLightPrint();

  const renderContent = () => {
    if (isGone)
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("client_reports.portal.gone")}
          description={t("client_reports.portal.gone_about")}
          customButton={
            <div className="flex justify-center">
              <AnchorButton
                variant="secondary"
                size="md"
                label={t("client_reports.portal.documents")}
                render={<Link href={getPath("documents")} />}
              />
            </div>
          }
          rootClassName="py-10"
        />
      );
    if (!report) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <div className="flex flex-col gap-6">
        {report.newer_id && (
          <div className="mx-auto w-full max-w-3xl">
            <Banner
              placement="inline"
              variant="info"
              description={t("client_reports.portal.newer")}
              actions={
                <AnchorButton
                  variant="secondary"
                  size="sm"
                  label={t("client_reports.portal.newer_link")}
                  render={<Link href={getPath(`reports/${report.newer_id}`)} />}
                />
              }
            />
          </div>
        )}
        <div data-print>
          <ReportBody
            content={report.content}
            logo={<WorkspaceLogo logo={portal.logo_url} name={report.content.agency} />}
            asOf={dayOf(report.published_at)}
            empty={report.content.text ? undefined : t("client_reports.body.nothing")}
            getItemPath={(itemId) => (openItems.has(itemId) ? getPath(`requests/${itemId}`) : undefined)}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      <PageHead title={name ? `${portal.name} - ${name}` : portal.name} />
      <PortalHeader
        icon={<PagesOutline className="size-4 text-tertiary" />}
        label={t("shared_pages.documents.title")}
        href={getPath("documents")}
        current={name}
        action={
          report && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              icon={<Icon icon={DownloadOutline} />}
              label={t("client_reports.portal.save")}
              loading={pdf.isLoading}
              onClick={() => void pdf.download()}
            />
          )
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">{renderContent()}</div>
    </>
  );
}
