/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { sortBy } from "lodash-es";
// plane imports
import { LinearProgress } from "@makeplane/propel/components/linear-progress";
import { useTranslation } from "@plane/i18n";
import type { TAmount, TTimeReport, TTimeReportRow } from "@plane/types";
import { cn } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// local imports
import { sumAmounts, useAmounts, useDuration } from "./helper";

export type TTimeGroup = "client" | "person" | "project";

type TGroupRow = {
  id: string;
  name: string;
  minutes: number;
  billable: number;
  worth: TAmount[];
  /** Minutes the client pays for each month */
  included: number | null;
};

const GROUP_KEYS = { client: "client_id", person: "user_id", project: "project_id" } as const;

export const sumMinutes = (rows: TTimeReportRow[]) => rows.reduce((sum, row) => sum + row.minutes, 0);

/** Right-aligned, so the numbers line up under their title. */
export const numberColumn = <T,>(key: string, content: string, render: (row: T) => ReactNode): DataTableColumn<T> => ({
  key,
  content,
  thRender: () => <span className="block w-full text-right">{content}</span>,
  tdRender: (row) => (
    <span className="block min-w-16 text-right text-body-xs-regular text-secondary tabular-nums">{render(row)}</span>
  ),
});

type Props = {
  report: TTimeReport;
  rows: TTimeReportRow[];
  groupBy: TTimeGroup;
  /** Monthly hours only make sense for a month. */
  isMonth: boolean;
  /** For people who see amounts */
  showsWorth: boolean;
};

export function TimeReportTable(props: Props) {
  const { report, rows, groupBy, isMonth, showsWorth } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatAmounts = useAmounts();

  const names = { client: report.clients, person: report.people, project: report.projects }[groupBy];
  const groups = new Map<string, TGroupRow>();
  for (const row of rows) {
    const id = row[GROUP_KEYS[groupBy]] ?? "";
    const client = groupBy === "client" ? report.clients.find((item) => item.id === id) : undefined;
    const group = groups.get(id) ?? {
      id,
      name: names.find((item) => item.id === id)?.name || t("time.report.no_client"),
      minutes: 0,
      billable: 0,
      worth: [],
      included: client?.monthly_hours ? client.monthly_hours * 60 : null,
    };
    group.minutes += row.minutes;
    group.billable += row.billable_minutes;
    group.worth = sumAmounts([...group.worth, ...(row.worth ?? [])]);
    groups.set(id, group);
  }

  const columns: DataTableColumn<TGroupRow>[] = [
    {
      key: "name",
      content: t(`time.report.${groupBy}`),
      tdRender: (row) => (
        <span
          className={cn(
            "block max-w-72 min-w-32 truncate text-body-xs-medium",
            row.id ? "text-primary" : "text-tertiary"
          )}
        >
          {row.name}
        </span>
      ),
    },
    numberColumn("hours", t("time.report.hours"), (row) => (
      <span className="font-medium text-primary">{formatDuration(row.minutes)}</span>
    )),
    numberColumn("billable", t("time.billable"), (row) => (row.billable ? formatDuration(row.billable) : "–")),
    ...(groupBy === "client" && isMonth && [...groups.values()].some((row) => row.included)
      ? [
          {
            key: "used",
            content: t("time.report.used"),
            tdRender: (row: TGroupRow) => {
              if (!row.id) return null;
              if (!row.included)
                return <span className="text-body-xs-regular text-tertiary">{t("time.report.no_monthly_hours")}</span>;
              const isOver = row.minutes > row.included;
              const total = formatDuration(row.included);
              const label = isOver
                ? t("time.report.over_by", { over: formatDuration(row.minutes - row.included), total })
                : t("time.report.left", { left: formatDuration(row.included - row.minutes), total });
              return (
                <span className="flex min-w-44 flex-col gap-1.5 py-1">
                  <span
                    className={cn("text-caption-md-medium", isOver ? "text-danger-primary" : "text-secondary")}
                    aria-hidden
                  >
                    {label}
                  </span>
                  <LinearProgress
                    value={Math.min(100, (row.minutes / row.included) * 100)}
                    size="sm"
                    variant={isOver ? "danger" : "brand"}
                    showValue={false}
                    aria-label={`${row.name}: ${label}`}
                  />
                </span>
              );
            },
          },
        ]
      : []),
    ...(showsWorth
      ? [numberColumn<TGroupRow>("worth", t("time.report.worth"), (row) => formatAmounts(row.worth) || "–")]
      : []),
  ];

  return (
    <DataTable<TGroupRow>
      columns={columns}
      data={sortBy([...groups.values()], (row) => -row.minutes)}
      keyExtractor={(row) => row.id || "none"}
    />
  );
}
