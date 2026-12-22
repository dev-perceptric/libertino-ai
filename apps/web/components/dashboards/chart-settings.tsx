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
import type { TChartKind, TChartMeasure, TChartSplit, TDashboardChart } from "@plane/types";
// local imports
import { MEASURES, getKinds, getSplits, useChartTitle } from "./helper";

// A select can't hold an empty value
const NO_SPLIT = "none";

type Props = {
  chart: TDashboardChart;
  /** Whether this person sees what time is worth */
  seesWorth: boolean;
  onChange: (change: Partial<TDashboardChart>) => void;
  onClose: () => void;
};

/** What a chart counts, what it's split by and how it looks. */
export function ChartSettings(props: Props) {
  const { chart, seesWorth, onChange, onClose } = props;
  // hooks
  const { t } = useTranslation();
  const getTitle = useChartTitle();
  // derived values
  const kinds = getKinds(chart.split);
  // Someone else may have added worth to a dashboard they share
  const measures = MEASURES.filter((measure) => measure !== "worth" || seesWorth || chart.measure === "worth");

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
        placeholder={getTitle({ ...chart, name: "" })}
        maxLength={100}
        value={chart.name}
        onChange={(e) => onChange({ name: e.target.value })}
      />
      <SelectField
        size="lg"
        label={t("dashboards.settings.measure")}
        options={measures.map((value) => ({ value, label: t(`dashboards.measure.${value}`) }))}
        value={chart.measure}
        onValueChange={(value) => value && onChange({ measure: value as TChartMeasure })}
      />
      <SelectField
        // It goes back to its first value when the chosen option disappears, so start again with the new options
        key={chart.measure}
        size="lg"
        label={t("dashboards.settings.split")}
        options={getSplits(chart.measure).map((value) => ({
          value: value || NO_SPLIT,
          label: t(`dashboards.split.${value || NO_SPLIT}`),
        }))}
        value={chart.split || NO_SPLIT}
        onValueChange={(value) => value && onChange({ split: value === NO_SPLIT ? "" : (value as TChartSplit) })}
      />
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
    </div>
  );
}
