/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TActivityValue,
  TRecordActivity,
  TReportDefinition,
  TReportEvery,
  TReportSources,
  TReportSharing,
} from "@plane/types";
// components
import { HistoryDialog } from "@/components/record-activity/history-dialog";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { getIntlLocale } from "@/components/time-tracking/helper";
// local imports
import { useDaysText, useFieldLabel, useWeekday } from "./helper";

const SCHEDULE = "schedule.";

const REPORT_FIELDS = new Set(
  "name text source date period filters groups columns sort chart project_id sharing people_count".split(" ")
);
const SCHEDULE_FIELDS = new Set(
  "every weekday day time people_count emails_count format skips_empty state owner_name".split(" ")
);

const SHARING: Record<TReportSharing, string> = { private: "private", people: "some", team: "team" };

const isKnown = (field: string): boolean =>
  !field || (field.startsWith(SCHEDULE) ? SCHEDULE_FIELDS.has(field.slice(SCHEDULE.length)) : REPORT_FIELDS.has(field));

/** A first schedule without people or addresses changes nothing about them. */
const isNobody = ({ field, old, new: next }: TRecordActivity): boolean => field.endsWith("_count") && !old && !next;

/** The day that doesn't matter: a report that's sent every week has no day of the month. */
const UNUSED_DAYS: Record<TReportEvery, string[]> = {
  day: ["weekday", "day"],
  week: ["day"],
  month: ["weekday"],
};

type Props = {
  workspaceSlug: string;
  reportId: string;
  /** What this person can see, for the names of columns and projects */
  catalog: TReportSources;
  isOpen: boolean;
  onClose: () => void;
};

/** Who changed what about a report, and about how it's sent. */
export function ReportHistory(props: Props) {
  const { workspaceSlug, reportId, catalog, isOpen, onClose } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const getFieldLabel = useFieldLabel();
  const getDaysText = useDaysText();
  const getWeekday = useWeekday();
  // derived values
  const known = new Set(
    catalog.sources.flatMap(({ columns, groups, dates }) => [...columns.map(({ key }) => key), ...groups, ...dates])
  );
  const list = new Intl.ListFormat(getIntlLocale(currentLocale), { type: "unit" });
  // Written as UTC, so no other clock comes in between
  const clock = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { timeStyle: "short", timeZone: "UTC" });

  const getProject = (value: TActivityValue) => catalog.values.project.find(({ id }) => id === value)?.name;
  const getColumnName = (key: string) => (known.has(key) ? getFieldLabel(key) : t("report_history.hidden_column"));

  const getFieldName = (field: string) => {
    if (field.startsWith(SCHEDULE)) {
      const name = field.slice(SCHEDULE.length);
      if (SCHEDULE_FIELDS.has(name)) return t(`report_history.schedule.${name}`);
    }
    return t(`report_history.fields.${REPORT_FIELDS.has(field) ? field : "other"}`);
  };

  const getPeriodText = ({ key, start, end }: Partial<TReportDefinition["period"]>) => {
    if (!key) return t("reports.settings.date_now");
    return key === "custom" && start && end ? getDaysText({ start, end }) : t(`reports.period.${key}`);
  };

  const getSortText = ({ column, descending }: TReportDefinition["sort"]) => {
    if (!column) return t("report_history.no_order");
    return t(`report_history.${descending ? "highest_first" : "lowest_first"}`, { column: getColumnName(column) });
  };

  const getChartText = ({ kind, column }: TReportDefinition["chart"]) =>
    list.format([t(`reports.chart.${kind}`), ...(kind !== "table" && column ? [getColumnName(column)] : [])]);

  const count = (key: string) => (value: unknown) => t(`report_history.${key}`, { count: Number(value) });

  /** The server writes these down as they're saved, so each has its own shape. */
  const texts: Record<string, (value: never) => string> = {
    source: (value: string) => t(`reports.source.${value}`),
    date: (value: string) => (value ? getColumnName(value) : t("reports.settings.date_now")),
    period: getPeriodText,
    filters: (value: unknown[]) => count("filters")(value.length),
    groups: (value: string[]) => (value.length ? list.format(value.map(getColumnName)) : t("report_history.not_split")),
    columns: (value: string[]) => list.format([...new Set(value.map(getColumnName))]),
    sort: getSortText,
    chart: getChartText,
    project_id: (value: string) => getProject(value) ?? "",
    sharing: (value: TReportSharing) => t(`reports.shared.${SHARING[value]}`),
    people_count: count("people"),
    [`${SCHEDULE}every`]: (value: string) => t(`reports.send.every_${value}`),
    [`${SCHEDULE}weekday`]: getWeekday,
    [`${SCHEDULE}time`]: (value: string) => clock.format(new Date(`2024-01-01T${value}Z`)),
    [`${SCHEDULE}people_count`]: count("people"),
    [`${SCHEDULE}emails_count`]: count("addresses"),
    [`${SCHEDULE}format`]: (value: string) => t(`reports.download.${value}`),
    [`${SCHEDULE}state`]: (value: string) => t(`report_history.state.${value}`),
  };

  const formatValue = (field: string, value: TActivityValue) => {
    if (value === null || (value === "" && field !== "date")) return undefined;
    const write = texts[field] as ((value: TActivityValue) => string) | undefined;
    // A change nobody told this page about never shows as code
    return write?.(value) ?? (typeof value === "object" ? t("record_activity.nothing") : undefined);
  };

  /** Only that it changed, when there's nothing to say about from what to what. */
  const tidyRow = (row: TRecordActivity): TRecordActivity => {
    const isSwap = row.field.endsWith("_count");
    const isUnknown =
      row.field === "project_id" ? [row.old, row.new].some((id) => id && !getProject(id)) : !isKnown(row.field);
    return (isSwap && row.old === row.new) || isUnknown ? { ...row, old: null, new: null } : row;
  };

  const tidyEvent = (event: TRecordActivity[]) => {
    const every = event.find(({ field }) => field === `${SCHEDULE}every`);
    const rhythm = (every?.new ?? every?.old) as TReportEvery | undefined;
    const unused = new Set(rhythm ? UNUSED_DAYS[rhythm]?.map((day) => `${SCHEDULE}${day}`) : []);
    const rows = event.filter((row) => !unused.has(row.field) && !isNobody(row));
    return (rows.length ? rows : event).map(tidyRow);
  };

  return (
    <HistoryDialog title={t("record_activity.title")} isOpen={isOpen} onClose={onClose}>
      <RecordActivityList
        workspaceSlug={workspaceSlug}
        recordType="report"
        recordId={reportId}
        fieldLabel={getFieldName}
        formatValue={formatValue}
        tidyEvent={tidyEvent}
      />
    </HistoryDialog>
  );
}
