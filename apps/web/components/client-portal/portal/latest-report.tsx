/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import Link from "next/link";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { AnalyticsOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TPortalReportRow } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { isWholeMonth, useSpanName } from "@/components/reports/span-name";
import { dayOf, getIntlLocale, parseDay } from "@/components/time-tracking/helper";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// services
import { PortalReportService } from "@/services/client-portal";
// local imports
import { usePortal } from "./context";

export const portalReportService = new PortalReportService();

const PAGE_SIZE = 12;
const NEWEST = 5;
const IS_NEWS_FOR = 14 * 24 * 60 * 60 * 1000;

/** Reports are on the page with documents, so without that page there are none. */
export const usePortalReports = () => {
  const { slug, preview } = usePortal();
  return usePagedList(
    `PORTAL_REPORTS_${slug}_${preview ?? ""}`,
    (offset, limit) => portalReportService.reports(slug, { offset, limit, preview }),
    { pageSize: PAGE_SIZE }
  );
};

function ReportRow({ report }: { report: TPortalReportRow }) {
  // hooks
  const { portal, getPath } = usePortal();
  const { t } = useTranslation();
  const formatDay = useDay();
  const getSpanName = useSpanName();
  // derived values
  const date = formatDay(dayOf(report.published_at));
  const details = [
    portal.companies.length > 1 && report.company_name,
    report.published_by
      ? t("client_reports.list.published_by", { name: report.published_by, date })
      : t("client_reports.list.published_on", { date }),
  ];

  return (
    <li>
      <Link
        href={getPath(`reports/${report.id}`)}
        className="flex items-start gap-3 px-4 py-3 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
      >
        <AnalyticsOutline aria-hidden className="mt-0.5 size-4 shrink-0 text-tertiary" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body-sm-medium break-words text-primary">
            {getSpanName(report.first_day, report.last_day)}
          </span>
          <span className="text-caption-md-regular break-words text-tertiary">
            {details.filter(Boolean).join(" · ")}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** What the team published for this client, above the documents they share. */
export function PortalReportGroup({ reports }: { reports: ReturnType<typeof usePortalReports> }) {
  const { list, error, isLoadingMore, loadMore, reload } = reports;
  // hooks
  const { t } = useTranslation();

  if (!list) return error ? <LoadErrorRow title={t("client_reports.list.failed")} onRetry={reload} /> : null;
  if (!list.results.length) return null;
  return (
    <section className="flex flex-col items-start gap-3">
      <h2 className="text-body-sm-semibold text-tertiary">{t("client_reports.portal.group")}</h2>
      <ul className="flex w-full flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
        {list.results.map((report) => (
          <ReportRow key={report.id} report={report} />
        ))}
      </ul>
      {list.results.length < list.total && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_reports.list.show_more")}
          loading={isLoadingMore}
          onClick={loadMore}
        />
      )}
    </section>
  );
}

/** "Your December report is here", on Home for two weeks. */
export function LatestReport() {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const { t, currentLocale } = useTranslation();
  const getSpanName = useSpanName();
  const { data } = useSWR(
    portal.sections.includes("documents") ? `PORTAL_REPORTS_NEWEST_${slug}_${preview ?? ""}` : null,
    () => portalReportService.reports(slug, { offset: 0, limit: NEWEST, preview })
  );
  const month = useMemo(
    () => new Intl.DateTimeFormat(getIntlLocale(currentLocale), { month: "long" }),
    [currentLocale]
  );
  // derived values
  const report = data?.results.reduce<TPortalReportRow | undefined>(
    (newest, row) => (newest && newest.published_at >= row.published_at ? newest : row),
    undefined
  );
  if (!report || Date.now() - new Date(report.published_at).getTime() > IS_NEWS_FOR) return null;
  const [first, last] = [parseDay(report.first_day), parseDay(report.last_day)];

  return (
    <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-subtle px-4 py-3.5">
      <span className="flex min-w-0 flex-col gap-0.5">
        <h2 className="text-body-sm-medium break-words text-primary">
          {isWholeMonth(first, last)
            ? t("client_reports.portal.latest", { month: month.format(first) })
            : t("client_reports.portal.latest_dates", { dates: getSpanName(report.first_day, report.last_day) })}
        </h2>
        {portal.companies.length > 1 && (
          <span className="text-caption-md-regular text-tertiary">{report.company_name}</span>
        )}
      </span>
      <Button
        variant="secondary"
        size="md"
        stretch="auto"
        label={t("client_reports.portal.read")}
        nativeButton={false}
        render={<Link href={getPath(`reports/${report.id}`)} />}
      />
    </section>
  );
}
