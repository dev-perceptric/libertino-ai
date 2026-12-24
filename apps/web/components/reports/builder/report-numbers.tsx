/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TReportDefinition, TReportQuestion, TReportResult, TReportSource } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
// services
import type { TReportError } from "@/services/reports.service";
// local imports
import type { TPickedNumber } from "../records-drawer";
import { RecordsDrawer } from "../records-drawer";
import { ReportChart } from "../report-chart";
import { ResultTable } from "../result-table";
import { ScopeNote } from "../scope-note";

const ROWS = ["1", "2", "3", "4"];

function NumbersLoader(props: { hasChart: boolean; isSlow: boolean }) {
  const { hasChart, isSlow } = props;
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className={cn("text-body-sm-regular text-secondary", { "sr-only": !isSlow })}>
        {t(isSlow ? "reports.result.slow" : "reports.result.loading")}
      </p>
      <Loader className="flex flex-col gap-3">
        {hasChart && <Loader.Item height="240px" width="100%" />}
        {ROWS.map((key) => (
          <Loader.Item key={key} height="40px" width="100%" />
        ))}
      </Loader>
    </div>
  );
}

type Props = {
  workspaceSlug: string;
  source: TReportSource;
  question: Required<Pick<TReportQuestion, "definition">> & TReportQuestion;
  /** New numbers are on their way, so these dim */
  isOld: boolean;
  isSlow: boolean;
  isLoadingMore: boolean;
  result: TReportResult | undefined;
  error: TReportError | undefined;
  onRetry: () => void;
  onShowMore: () => void;
  onSort: (sort: TReportDefinition["sort"]) => void;
  onRemoveFilters: () => void;
};

/** What a report comes to: its chart, its table and what's behind each number. */
export function ReportNumbers(props: Props) {
  const { workspaceSlug, source, question, isOld, isSlow, isLoadingMore, result, error } = props;
  const { onRetry, onShowMore, onSort, onRemoveFilters } = props;
  // states
  const [picked, setPicked] = useState<TPickedNumber | undefined>();
  // hooks
  const { t } = useTranslation();
  // derived values
  const { definition } = question;
  const hasFilters = definition.filters.length > 0;
  const hasDate = Boolean(definition.date);

  if (error)
    return error.error ? (
      <EmptyStateCompact
        assetKey="no-access"
        title={t("reports.result.refused")}
        description={error.error}
        rootClassName="py-10"
      />
    ) : (
      <PortalLoadError onRetry={onRetry} />
    );
  if (!result) return <NumbersLoader hasChart={definition.chart.kind !== "table"} isSlow={isSlow} />;

  const getEmptyDescription = () => {
    if (hasDate) return t(hasFilters ? "reports.result.empty_description" : "reports.result.empty_dates");
    return hasFilters ? t("reports.result.empty_now_description") : undefined;
  };

  return (
    <div className="flex flex-col gap-5" aria-busy={isOld}>
      <p role="status" className={cn("text-body-sm-regular text-secondary", { "sr-only": !isSlow })}>
        {isOld && t(isSlow ? "reports.result.slow" : "reports.result.loading")}
      </p>
      {result.rows.length === 0 ? (
        <EmptyStateCompact
          assetKey="chart"
          title={t(hasDate ? "reports.result.empty" : "reports.result.empty_now")}
          description={getEmptyDescription()}
          actions={
            hasFilters
              ? [{ label: t("reports.filter.remove_all"), variant: "secondary", onClick: onRemoveFilters }]
              : []
          }
          rootClassName="py-16"
        />
      ) : (
        <div className={cn("flex flex-col gap-5 motion-safe:transition-opacity", { "opacity-50": isOld })}>
          {result.chart && (
            <ReportChart
              source={source}
              definition={definition}
              result={result}
              onPick={(keys, names, column) => setPicked({ keys, names, column })}
            />
          )}
          <ScopeNote result={result} />
          <ResultTable
            source={source}
            sort={definition.sort}
            result={result}
            onSort={onSort}
            onPick={(keys, names, column) => setPicked({ keys, names, column })}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-xs-regular text-tertiary">
              {t(result.rows.length < result.total ? "reports.result.rows" : "reports.result.all_rows", {
                shown: result.rows.length,
                count: result.total,
              })}
            </p>
            {result.rows.length < result.total && (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("reports.result.show_more")}
                loading={isLoadingMore}
                onClick={onShowMore}
              />
            )}
          </div>
        </div>
      )}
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
