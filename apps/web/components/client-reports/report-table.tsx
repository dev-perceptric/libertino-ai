/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TClientReportRow } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { useSpanName } from "@/components/reports/span-name";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { useElementWidth } from "@/hooks/use-element-width";
// local imports
import { getClientReportUrl } from "./helper";

/** The table fits in this width in every language. With less, each report gets a card. */
const TABLE_WIDTH = 680;

export function ClientReportBadge({ report }: { report: Pick<TClientReportRow, "state"> }) {
  // hooks
  const { t } = useTranslation();
  return (
    <Badge
      variant={report.state === "draft" ? "neutral" : "success"}
      size="sm"
      label={t(`client_reports.state.${report.state}`)}
    />
  );
}

const useByText = () => {
  const { t } = useTranslation();
  const formatDay = useDay();
  return ({ published_at: at, published_by: by, owner }: TClientReportRow): string => {
    if (!at) return owner ? t("client_reports.list.made_by", { name: owner.name }) : "";
    const date = formatDay(dayOf(at));
    return by
      ? t("client_reports.list.published_by", { name: by.name, date })
      : t("client_reports.list.published_on", { date });
  };
};

type TRowProps = { workspaceSlug: string; report: TClientReportRow };

function PeriodLink({ workspaceSlug, report }: TRowProps) {
  // hooks
  const { t } = useTranslation();
  const getSpanName = useSpanName();

  return (
    <span className="flex min-w-0 flex-col">
      <Link
        href={getClientReportUrl(workspaceSlug, report.id)}
        className="truncate rounded-xs text-body-xs-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {getSpanName(report.first_day, report.last_day)}
      </Link>
      {report.version > 1 && (
        <span className="text-caption-md-regular text-tertiary">
          {t("client_reports.list.version", { version: report.version })}
        </span>
      )}
    </span>
  );
}

type Props = {
  workspaceSlug: string;
  reports: TClientReportRow[];
  total: number;
  /** On the page of a client it's always the same one. */
  hasClient?: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
};

/** Reports for clients, the newest days first. */
export function ClientReportTable(props: Props) {
  const { workspaceSlug, reports, total, hasClient = true, isLoadingMore, onLoadMore } = props;
  // hooks
  const { ref, width = 0 } = useElementWidth();
  const { t } = useTranslation();
  const getBy = useByText();

  const columns: DataTableColumn<TClientReportRow>[] = [
    {
      key: "period",
      content: t("client_reports.list.period"),
      tdRender: (report) => (
        <span className="flex max-w-64 min-w-28 py-0.5">
          <PeriodLink workspaceSlug={workspaceSlug} report={report} />
        </span>
      ),
    },
    ...(hasClient
      ? [
          {
            key: "client",
            content: t("client_reports.list.client"),
            tdRender: ({ client_name: name }: TClientReportRow) => (
              <span className="block max-w-56 truncate text-body-xs-regular text-secondary" title={name}>
                {name}
              </span>
            ),
          },
        ]
      : []),
    {
      key: "state",
      content: t("client_reports.list.state"),
      tdRender: (report) => <ClientReportBadge report={report} />,
    },
    {
      key: "by",
      content: t("client_reports.list.by"),
      tdRender: (report) => <span className="text-body-xs-regular text-secondary">{getBy(report)}</span>,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div ref={ref} className="w-full">
        {width >= TABLE_WIDTH ? (
          <DataTable<TClientReportRow> columns={columns} data={reports} keyExtractor={({ id }) => id} />
        ) : (
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2">
            {reports.map((report) => (
              <li key={report.id} className="relative flex flex-col gap-2 p-3 hover:bg-layer-2-hover">
                <div className="flex items-start justify-between gap-3">
                  {/* The whole card opens it */}
                  <span className="min-w-0 [&_a]:after:absolute [&_a]:after:inset-0">
                    <PeriodLink workspaceSlug={workspaceSlug} report={report} />
                    {hasClient && (
                      <span className="block truncate text-body-xs-regular text-secondary">{report.client_name}</span>
                    )}
                  </span>
                  <ClientReportBadge report={report} />
                </div>
                <span className="text-caption-md-regular text-tertiary">{getBy(report)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {reports.length < total && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("client_reports.list.show_more")}
            loading={isLoadingMore}
            onClick={onLoadMore}
          />
        </span>
      )}
    </div>
  );
}
