/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TReportDefinition, TReportSource, TReportSources } from "@plane/types";
// services
import type { TReportError } from "@/services/reports.service";
// local imports
import { useFieldLabel } from "../helper";
import { ChartField } from "./chart-field";
import { ColumnsField } from "./columns-field";
import { GroupField } from "./group-field";

const NOW = "";

type Props = {
  catalog: TReportSources;
  source: TReportSource;
  definition: TReportDefinition;
  /** What the server refused, which shows beside the setting it's about */
  error?: TReportError;
  onChange: (change: Partial<TReportDefinition>) => void;
  /** Another subject is another report */
  onRestart: (definition: TReportDefinition) => void;
};

/** What a report is about, how it's split, its columns and its chart. */
export function SettingsPanel(props: Props) {
  const { catalog, source, definition, error, onChange, onRestart } = props;
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();
  // derived values
  const { date, groups, columns } = definition;
  const getError = (field: string) => (error?.field === field ? error.error : undefined);

  return (
    <div className="flex flex-col gap-5">
      <SelectField
        size="lg"
        label={t("reports.settings.about")}
        options={catalog.sources.map(({ key }) => ({ value: key, label: t(`reports.source.${key}`) }))}
        value={source.key}
        error={getError("source")}
        onValueChange={(value) => {
          const next = catalog.sources.find(({ key }) => key === value);
          if (next && next !== source) onRestart(next.starts[0].definition);
        }}
      />
      {(source.dates.length > 1 || source.can_be_now) && (
        <SelectField
          key={source.key}
          size="lg"
          label={t("reports.settings.date")}
          options={[
            ...(source.can_be_now ? [{ value: NOW, label: t("reports.settings.date_now") }] : []),
            ...source.dates.map((key) => ({ value: key, label: getFieldLabel(key) })),
          ]}
          value={date}
          error={getError("date")}
          onValueChange={(value) => onChange({ date: value ?? NOW })}
        />
      )}
      <GroupField
        source={source}
        date={date}
        groups={groups}
        error={getError("groups")}
        onChange={(next) => onChange({ groups: next })}
      />
      <ColumnsField
        source={source}
        isSplit={groups.length > 0}
        columns={columns}
        error={getError("columns")}
        onChange={(next) => onChange({ columns: next })}
      />
      <ChartField
        source={source}
        definition={definition}
        error={getError("chart")}
        onChange={(chart) => onChange({ chart })}
      />
    </div>
  );
}
