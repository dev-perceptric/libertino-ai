/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TReportChartKind, TReportDefinition, TReportSource } from "@plane/types";
// local imports
import { getCharts, getNumbers, useFieldLabel } from "../helper";

type Props = {
  source: TReportSource;
  definition: TReportDefinition;
  error?: string;
  onChange: (chart: TReportDefinition["chart"]) => void;
};

/** How a report looks. Only what fits is on offer. */
export function ChartField(props: Props) {
  const { source, definition, error, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();
  // derived values
  const { groups, columns, chart } = definition;
  const numbers = getNumbers(source, columns);
  const column = chart.column ?? numbers[0];
  const kinds = getCharts(source, groups, column);
  // An amount someone else put in the chart, and this person can't pick
  const offered = column && !numbers.includes(column) ? [...numbers, column] : numbers;

  if (kinds.length < 2) return null;

  return (
    <div className="flex flex-col gap-3">
      <SelectField
        key={kinds.join()}
        size="lg"
        label={t("reports.settings.show_as")}
        options={kinds.map((kind) => ({ value: kind, label: t(`reports.chart.${kind}`) }))}
        value={chart.kind}
        onValueChange={(value) => {
          if (!value) return;
          onChange(value === "table" ? { kind: "table" } : { kind: value as TReportChartKind, column });
        }}
        error={error}
      />
      {chart.kind !== "table" && offered.length > 1 && (
        <SelectField
          key={offered.join()}
          size="lg"
          label={t("reports.settings.chart_number")}
          options={offered.map((number) => ({ value: number, label: getFieldLabel(number) }))}
          value={column}
          onValueChange={(value) => value && onChange({ ...chart, column: value })}
        />
      )}
    </div>
  );
}
