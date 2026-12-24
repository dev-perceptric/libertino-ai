/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TDashboardChart, TReportBar, TReportPage } from "@plane/types";
import { cn } from "@plane/utils";
// components
import type { TOpenNumber } from "@/components/answers/number-panel";
import { NumberPanel } from "@/components/answers/number-panel";
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import { useChartData, useChartRecords } from "@/hooks/use-dashboards";
// local imports
import { AttentionList } from "./attention-list";
import { BarsChart, DonutChart, LineChart, NumberChart, REST_COLOR } from "./charts";
import { CompareNote, IgnoredNote } from "./compare-note";
import { getCountKey, useChartTitle, useChartValue, useRowLabel, useShortChartValue } from "./helper";
import { MEASURES, isOverTime } from "./measures";
import { OtherCurrencies } from "./other-currencies";

// The budgets that need a look have a list of their own
const CHARTS = { number: NumberChart, bars: BarsChart, donut: DonutChart, line: LineChart, list: NumberChart };

// A quarter can touch this many weeks
const MAX_DATES = 14;

// The same as the progress bar on a project's overview
const STATUS_COLORS: Record<string, string> = {
  todo: "text-placeholder",
  started: "text-[color:var(--background-color-info-primary)]",
  waiting: "text-[color:var(--background-color-warning-primary)]",
};
const getStatusColor = ({ key }: Pick<TReportBar, "key">) => STATUS_COLORS[String(key)] ?? REST_COLOR;

/** The inside of a chart, with its numbers loaded. */
export const ChartView = observer(function ChartView(props: {
  workspaceSlug: string;
  chart: TDashboardChart;
  /** The period and filters of the whole dashboard */
  choices: TReportPage;
  /** While someone changes the dashboard, its numbers don't open */
  isEditing?: boolean;
}) {
  const { workspaceSlug, chart, choices, isEditing = false } = props;
  // states
  const [number, setNumber] = useState<TOpenNumber | undefined>();
  // hooks
  const { data, error, mutate, isHidden } = useChartData(workspaceSlug, chart.measure, chart.split, choices);
  const { t } = useTranslation();
  const formatValue = useChartValue(chart.measure);
  const formatShortValue = useShortChartValue(chart.measure);
  const getLabel = useRowLabel(chart.split);
  const getTitle = useChartTitle();
  const getRecords = useChartRecords(workspaceSlug, chart, choices);
  const formatDuration = useDuration();
  // derived values
  const { measure, split, kind } = chart;
  const { unit, hasRecords } = MEASURES[measure];
  const isShare = unit === "percent";
  const isByDate = isOverTime(split);
  const Chart = CHARTS[kind];

  const openNumber = (label: string, part: { key?: string | null; currency?: string }) => {
    const title = getTitle(chart, Boolean(choices.period));
    setNumber({
      id: JSON.stringify([workspaceSlug, measure, split, part, choices]),
      title: label ? `${title}: ${label}` : title,
      about: isShare ? t("dashboards.billed_time") : t(getCountKey(measure, true)),
      load: getRecords(part),
    });
  };

  if (isHidden) return <p className="text-body-xs-regular text-tertiary">{t("answers.refused")}</p>;
  if (data) {
    // A number says something at zero too
    const hasNoRoom = isShare && data.total === null;
    const isEmpty = hasNoRoom || (kind !== "number" && data.rows.every(({ value }) => !value));
    const { compare, waiting_minutes: waiting } = data;
    const canOpen = hasRecords && !isEditing;
    if (kind === "list")
      return (
        <>
          <AttentionList rows={data.rows} hasBudgets={data.has_budgets ?? true} />
          <IgnoredNote ignored={data.ignored} />
        </>
      );
    // Weeks and months never match, so the first one goes with the first one
    const getBefore = ({ key }: TReportBar, index: number) =>
      (isByDate ? compare?.rows[index] : compare?.rows.find((row) => row.key === key))?.value;
    return (
      <>
        {isEmpty ? (
          <p className="text-body-xs-regular text-tertiary">
            {t(hasNoRoom ? "answers.sentence.billed.no_room" : "dashboards.nothing")}
          </p>
        ) : (
          <Chart
            data={data}
            formatValue={formatValue}
            formatShortValue={formatShortValue}
            getLabel={getLabel}
            getColor={split === "status" ? getStatusColor : undefined}
            getBefore={compare && getBefore}
            isOverTime={isByDate}
            isShare={isShare}
            maxBars={isByDate ? MAX_DATES : undefined}
            onPick={canOpen ? (row) => openNumber(getLabel(row), { key: String(row.key ?? "") || null }) : undefined}
            total={
              canOpen
                ? { label: getTitle(chart, Boolean(choices.period)), onPick: () => openNumber("", {}) }
                : undefined
            }
          />
        )}
        <OtherCurrencies
          others={data.others}
          onPick={canOpen ? ({ currency }) => openNumber(currency, { currency }) : undefined}
        />
        {waiting ? (
          <p className="text-body-xs-regular text-tertiary">
            {t("answers.note.waiting", { hours: formatDuration(waiting) })}
          </p>
        ) : null}
        {compare && (
          <CompareNote
            total={data.total}
            before={compare}
            isShare={isShare}
            isDrawn={!isEmpty && (kind === "bars" || kind === "line")}
            formatValue={formatValue}
          />
        )}
        <IgnoredNote ignored={data.ignored} />
        <NumberPanel number={number} onClose={() => setNumber(undefined)} />
      </>
    );
  }
  if (error)
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-xs-regular text-tertiary">
        {error.error ?? t("client_portal.common.load_failed")}
        {!error.error && (
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("client_portal.common.retry")}
            onClick={() => void mutate()}
          />
        )}
      </div>
    );
  return (
    <Loader className={cn("w-full", chart.kind === "number" ? "max-w-24" : "")}>
      <Loader.Item height={chart.kind === "number" ? "32px" : "128px"} width="100%" />
    </Loader>
  );
});
