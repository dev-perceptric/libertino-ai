/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TChartKind, TChartMeasure, TChartSplit, TDashboardChart, TDashboardItem } from "@plane/types";
// hooks
import { useModules } from "@/hooks/use-modules";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { useReport, useReports } from "@/hooks/use-reports";
// local imports
import { NEW_CHART, changeChart, getSplits, isReportChart, useChartTitle } from "./helper";
import { GROUPS, canSeeMeasure, getKinds, isMeasureOn } from "./measures";

// A select can't hold an empty value
const NO_SPLIT = "none";
const COUNT = "count";
const REPORT = "report";

// More than anyone picks from a list
const MAX_REPORTS = 200;

type Props = {
  workspaceSlug: string;
  chart: TDashboardItem;
  onChange: (chart: TDashboardItem) => void;
  onClose: () => void;
};

/** A saved report, or something to count. Without reports there's nothing to choose. */
function SourceFields(props: Pick<Props, "workspaceSlug" | "chart" | "onChange">) {
  const { workspaceSlug, chart, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const { data } = useReports(workspaceSlug, { limit: MAX_REPORTS });
  const reportId = isReportChart(chart) ? chart.report_id : undefined;
  const { data: report } = useReport(workspaceSlug, reportId);
  // derived values
  const reports = data?.results ?? [];
  const { id, name, width } = chart;
  // One that's gone, or that isn't shared with whoever changes the dashboard
  const missing = reportId && data && !reports.some((item) => item.id === reportId) ? [reportId] : [];

  if (!reportId && reports.length === 0) return null;
  return (
    <>
      <SelectField
        size="lg"
        label={t("dashboards.settings.from")}
        options={[
          { value: COUNT, label: t("dashboards.settings.from_count") },
          { value: REPORT, label: t("dashboards.settings.from_report") },
        ]}
        value={reportId ? REPORT : COUNT}
        onValueChange={(value) => {
          if (value === COUNT) onChange({ ...NEW_CHART, id, name, width });
          else if (!reportId) onChange({ id, name, width, report_id: reports[0].id });
        }}
      />
      {reportId && (
        <SelectField
          key={reports.length}
          size="lg"
          label={t("dashboards.report.title")}
          options={[
            ...reports.map((item) => ({ value: item.id, label: item.name })),
            ...missing.map((value) => ({ value, label: report?.name ?? t("dashboards.report.gone") })),
          ]}
          value={reportId}
          hint={report && report.sharing !== "team" ? t(`dashboards.report.${report.sharing}`) : undefined}
          onValueChange={(value) => value && onChange({ id, name, width, report_id: value })}
        />
      )}
    </>
  );
}

function CountFields(
  props: Pick<Props, "workspaceSlug"> & {
    chart: TDashboardChart;
    onChange: (change: Partial<TDashboardChart>) => void;
  }
) {
  const { workspaceSlug, chart, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const { isOn } = useModules(workspaceSlug);
  const access = useMoneyAccess(workspaceSlug);
  // derived values
  const kinds = getKinds(chart.measure, chart.split);
  const splits = getSplits(chart.measure);
  // Someone else may have added a number to a dashboard they share that this person can't see
  const isOffered = (measure: TChartMeasure) =>
    measure === chart.measure || (canSeeMeasure(measure, access) && isMeasureOn(measure, isOn));

  return (
    <>
      <SelectField
        size="lg"
        label={t("dashboards.settings.measure")}
        options={GROUPS.map(({ key, measures }) => ({
          key,
          label: t(`dashboards.group.${key}`),
          options: measures.filter(isOffered).map((value) => ({ value, label: t(`dashboards.measure.${value}`) })),
        }))}
        value={chart.measure}
        onValueChange={(value) => value && onChange({ measure: value as TChartMeasure })}
      />
      {splits.length > 1 && (
        <SelectField
          // It goes back to its first value when the chosen option disappears, so start again with the new options
          key={chart.measure}
          size="lg"
          label={t("dashboards.settings.split")}
          options={splits.map((value) => ({
            value: value || NO_SPLIT,
            label: t(`dashboards.split.${value || NO_SPLIT}`),
          }))}
          value={chart.split || NO_SPLIT}
          onValueChange={(value) => value && onChange({ split: value === NO_SPLIT ? "" : (value as TChartSplit) })}
        />
      )}
      {kinds.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-body-xs-medium text-secondary">{t("dashboards.settings.kind")}</span>
          <Tabs
            variant="contained"
            stretch="full"
            value={chart.kind}
            onValueChange={(value) => onChange({ kind: value as TChartKind })}
          >
            <TabsList aria-label={t("dashboards.settings.kind")}>
              {kinds.map((kind) => (
                <Tab key={kind} value={kind} label={t(`dashboards.kind.${kind}`)} />
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
    </>
  );
}

/** What a chart shows, what it's split by and how it looks. */
export function ChartSettings(props: Props) {
  const { workspaceSlug, chart, onChange, onClose } = props;
  // hooks
  const { t } = useTranslation();
  const getTitle = useChartTitle();
  const { data: report } = useReport(workspaceSlug, isReportChart(chart) ? chart.report_id : undefined);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-body-sm-semibold text-primary">{t("dashboards.settings.title")}</h2>
        <IconButton
          variant="ghost"
          size="sm"
          aria-label={t("dashboards.settings.close")}
          icon={<Icon icon={CloseOutline} />}
          onClick={onClose}
        />
      </div>
      <InputField
        size="lg"
        orientation="vertical"
        name="chart_name"
        autoComplete="off"
        label={t("dashboards.settings.name")}
        placeholder={isReportChart(chart) ? report?.name : getTitle({ ...chart, name: "" })}
        maxLength={100}
        value={chart.name}
        onChange={(e) => onChange({ ...chart, name: e.target.value })}
      />
      <SourceFields workspaceSlug={workspaceSlug} chart={chart} onChange={onChange} />
      {!isReportChart(chart) && (
        <CountFields
          workspaceSlug={workspaceSlug}
          chart={chart}
          onChange={(change) => onChange(changeChart(chart, change))}
        />
      )}
    </div>
  );
}
