/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TDashboardReportChart, TReportPage } from "@plane/types";
// components
import { useModuleNames } from "@/components/module-switches/use-module-names";
import { getColumn, getReportUrl, isTimeGroup, useNumberText } from "@/components/reports/helper";
import type { TPickedNumber } from "@/components/reports/records-drawer";
import { RecordsDrawer } from "@/components/reports/records-drawer";
import { ReportPicture } from "@/components/reports/report-chart";
import { ResultTable } from "@/components/reports/result-table";
import { ScopeNote } from "@/components/reports/scope-note";
// hooks
import { useModules } from "@/hooks/use-modules";
import { useReport, useReportResult, useReportSources } from "@/hooks/use-reports";
// services
import type { TReportError } from "@/services/reports.service";
// local imports
import { CompareNote, IgnoredNote } from "./compare-note";

// The report itself has the rest
const MAX_ROWS = 5;
const MISSING = 404;
const NOTE = "text-body-xs-regular text-tertiary";

type Props = {
  workspaceSlug: string;
  chart: TDashboardReportChart;
  choices: TReportPage;
};

/** A saved report on a dashboard. It follows the report, and what the reader can see. */
export function ReportChartView(props: Props) {
  const { workspaceSlug, chart, choices } = props;
  // states
  const [picked, setPicked] = useState<TPickedNumber | undefined>();
  // hooks
  const { t } = useTranslation();
  const getNumberText = useNumberText();
  const { isOn, isLoaded } = useModules(workspaceSlug);
  const getModuleNames = useModuleNames();
  const { data: catalog, error: catalogError, mutate: reloadCatalog } = useReportSources(workspaceSlug);
  const { data: report, error: reportError, mutate: reloadReport } = useReport(workspaceSlug, chart.report_id);
  const question = { report_id: chart.report_id, page: choices };
  const {
    data: result,
    error,
    mutate,
    isOld,
    isSlow,
  } = useReportResult(workspaceSlug, report ? question : undefined, MAX_ROWS);
  // derived values
  const problem: TReportError | undefined = reportError ?? catalogError ?? error;
  const source = catalog?.sources.find(({ key }) => key === report?.source);

  if (isLoaded && !isOn("reports"))
    return <p className={NOTE}>{t("module_switches.off.title", { module: getModuleNames(["reports"]) })}</p>;
  if (problem?.status === MISSING) return <p className={NOTE}>{t("dashboards.report.missing")}</p>;
  if (problem)
    return (
      <div className={`flex flex-wrap items-center gap-2 ${NOTE}`}>
        {problem.error ?? t("client_portal.common.load_failed")}
        {!problem.error && (
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("client_portal.common.retry")}
            onClick={() => {
              void reloadCatalog();
              void reloadReport();
              void mutate();
            }}
          />
        )}
      </div>
    );
  if (!report || !source || !result)
    return (
      <>
        {isSlow && <p className={NOTE}>{t("reports.result.slow")}</p>}
        <Loader className="w-full">
          <Loader.Item height="128px" width="100%" />
        </Loader>
      </>
    );

  const { definition } = report;
  const column = getColumn(source, definition.chart.column ?? "");
  const kind = column?.kind ?? "count";
  const { compare } = result;
  const isDrawn =
    ["bars", "line"].includes(definition.chart.kind) &&
    !(definition.groups.length > 1 && definition.chart.kind === "line");
  const handlePick = (keys: TPickedNumber["keys"], names: string[], picks: string) =>
    setPicked({ keys, names, column: picks });

  return (
    <div className={`flex flex-col gap-3 ${isOld ? "opacity-50" : ""}`} aria-busy={isOld}>
      {result.chart ? (
        <ReportPicture
          source={source}
          definition={definition}
          result={result}
          getBefore={
            compare
              ? ({ key }, index) =>
                  // Dates never match, so the first one goes with the first one. Both have every date
                  isTimeGroup(definition.groups[0])
                    ? compare.rows[index]?.value
                    : compare.rows.find((row) => row.key === key)?.value
              : undefined
          }
          onPick={handlePick}
        />
      ) : result.rows.length > 0 ? (
        <ResultTable source={source} sort={{}} result={result} onPick={handlePick} />
      ) : (
        <p className={NOTE}>{t("dashboards.nothing")}</p>
      )}
      {compare && result.chart && (
        <CompareNote
          total={result.chart.total}
          before={compare}
          isShare={column?.is_share}
          isDrawn={isDrawn}
          formatValue={(value) => getNumberText(kind, value)}
        />
      )}
      <IgnoredNote ignored={result.ignored} isReport />
      <ScopeNote result={result} />
      <Link
        href={getReportUrl(workspaceSlug, report.id)}
        className="self-start rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {!result.chart && result.rows.length < result.total
          ? t("dashboards.report.all_rows", { count: result.total })
          : t("dashboards.report.open")}
      </Link>
      <RecordsDrawer
        workspaceSlug={workspaceSlug}
        source={source}
        question={question}
        picked={picked}
        onClose={() => setPicked(undefined)}
      />
    </div>
  );
}
