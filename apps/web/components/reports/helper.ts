/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TAmount,
  TReportCell,
  TReportChartKind,
  TReportDays,
  TReportDefinition,
  TReportFieldKind,
  TReportFilter,
  TReportFilterOp,
  TReportKey,
  TReportPeriodKey,
  TReportResult,
  TReportRow,
  TReportSource,
  TReportValues,
} from "@plane/types";
// components
import { getIntlLocale, parseDay, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
// helpers
import { formatCurrency } from "@/helpers/currency.helper";

export const MAX_GROUPS = 3;
export const MAX_COLUMNS = 12;
export const MAX_FILTERS = 20;
export const NOTHING = "–";

export const PERIODS: TReportPeriodKey[] = [
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "this_year",
  "last_year",
  "last_30_days",
  "last_90_days",
  "last_12_months",
  "custom",
];

const DEFAULT_PERIOD: TReportPeriodKey = "this_month";
/** Only for people who see every amount */
const AMOUNTS = new Set([
  "worth",
  "earned",
  "invoiced",
  "to_invoice",
  "unpaid",
  "cost",
  "profit",
  "margin",
  "price_per_hour",
]);
/** What's left can be less than nothing, so it's no part of a whole */
const BELOW_ZERO = new Set(["profit"]);
/** These are divided by something else, so there's no list that adds up to them */
const DIVIDED = new Set(["margin", "price_per_hour"]);
const TIME_GROUPS = new Set(["day", "week", "month", "quarter", "year"]);
const CHOICE_KINDS = new Set<TReportFieldKind>(["priority", "state_group", "health"]);

export const isTimeGroup = (group: string | undefined) => TIME_GROUPS.has(group ?? "");

export const hasRecords = (column: string) => !DIVIDED.has(column);

/** Whether there's a number nobody can work out: nothing to divide by, or more than one currency. */
export const hasUnknown = ({ columns, rows, totals }: Pick<TReportResult, "columns" | "rows" | "totals">): boolean =>
  columns
    .filter(({ key, is_hidden }) => !is_hidden && (BELOW_ZERO.has(key) || DIVIDED.has(key)))
    .some(({ key }) => totals[key] === null || rows.some(({ values }) => values[key] === null));

export const hasAmounts = ({ columns }: Pick<TReportDefinition, "columns">): boolean =>
  columns.some((column) => AMOUNTS.has(column));

// Definitions

export const getColumn = (source: TReportSource | undefined, key: string) =>
  source?.columns.find((column) => column.key === key);

export const getNumbers = (source: TReportSource, columns: string[]) =>
  columns.filter((key) => getColumn(source, key)?.is_number);

/** A record can have more than one of these, such as people, so its parts can add up to more than the whole. */
const hasMany = (source: TReportSource, group: string) => getColumn(source, group)?.can_sort === false;

/** What a report can be split by. Parts of time need a date to go by. */
export const getGroups = (source: TReportSource, date: string) =>
  source.groups.filter((group) => date || !isTimeGroup(group));

/** The ways to show a number that make sense. The server refuses the rest. */
export const getCharts = (source: TReportSource, groups: string[], column: string | undefined): TReportChartKind[] => {
  if (!column) return ["table"];
  const [first, second] = groups;
  const hasParts = !getColumn(source, column)?.is_share && !BELOW_ZERO.has(column);
  const fits: Record<TReportChartKind, boolean> = {
    table: true,
    number: true,
    bars: Boolean(first) || source.names_rows,
    line: isTimeGroup(first),
    stacked: Boolean(second) && hasParts && !hasMany(source, second),
    donut: Boolean(first) && hasParts && !isTimeGroup(first) && !hasMany(source, first),
  };
  return source.charts.filter((kind) => fits[kind]);
};

const getStart = (source: TReportSource, isSplit: boolean) =>
  source.starts.find(({ definition }) => definition.groups.length > 0 === isSplit)?.definition;

/** A split report has numbers only, and a list needs to say what each row is. */
const fitColumns = (source: TReportSource, before: TReportDefinition, next: TReportDefinition) => {
  if (next.groups.length > 0) {
    const numbers = getNumbers(source, next.columns);
    return numbers.length > 0 ? numbers : (getStart(source, true)?.columns ?? []);
  }
  return before.groups.length > 0 ? (getStart(source, false)?.columns ?? next.columns) : next.columns;
};

/** The report after a change, with the choices that don't fit anymore replaced by ones that do. */
export const changeDefinition = (
  source: TReportSource,
  before: TReportDefinition,
  change: Partial<TReportDefinition>
): TReportDefinition => {
  const next = { ...before, ...change };
  const period = next.date ? (next.period.key ? next.period : { key: DEFAULT_PERIOD }) : {};
  const groups = next.groups.filter((group) => getGroups(source, next.date).includes(group));
  const columns = fitColumns(source, before, { ...next, groups });
  const numbers = getNumbers(source, columns);
  const column = next.chart.column && numbers.includes(next.chart.column) ? next.chart.column : numbers[0];
  const fits = next.chart.kind !== "table" && getCharts(source, groups, column).includes(next.chart.kind);
  return {
    ...next,
    period,
    groups,
    columns,
    sort: columns.includes(next.sort.column ?? "") ? next.sort : {},
    chart: fits ? { kind: next.chart.kind, column } : { kind: "table" },
  };
};

/** "Has no date" says it all, so there's nothing to fill in. */
export const isAboutNothing = (op: TReportFilterOp) => op === "empty" || op === "not_empty";

/** Whether a filter says what to look for. One that's still being filled in doesn't count yet. */
export const isFilterComplete = ({ op, value }: TReportFilter) => {
  if (isAboutNothing(op) || typeof value === "boolean" || typeof value === "number") return true;
  return typeof value === "string" ? value.trim() !== "" : Boolean(value?.length);
};

/** The report without the filters that aren't filled in yet. This is what's asked and saved. */
export const getFinished = (definition: TReportDefinition): TReportDefinition => ({
  ...definition,
  filters: definition.filters
    .filter(isFilterComplete)
    .map(({ field, op, value }) => ({ field, op, value: isAboutNothing(op) ? null : value })),
});

/** Everything a definition asks, in one order, however it was put together. */
const writeDown = ({ source, date, period, filters, groups, columns, sort, chart }: TReportDefinition) =>
  JSON.stringify([
    source,
    date,
    [period.key, period.start, period.end],
    filters.map(({ field, op, value }) => [field, op, value]),
    groups,
    columns,
    [sort.column, sort.descending],
    [chart.kind, chart.column],
  ]);

export const isSameDefinition = (one: TReportDefinition, other: TReportDefinition) =>
  writeDown(one) === writeDown(other);

export const getReportUrl = (workspaceSlug: string, reportId = "") =>
  `/${workspaceSlug}/reports/${reportId ? `${reportId}/` : ""}`;

// Words

/** The name of anything a report has: a column, a number, a date or a part of time. */
export const useFieldLabel = () => {
  const { t } = useTranslation();
  return useCallback((key: string) => t(`reports.fields.${key}`), [t]);
};

const useFormats = () => {
  const { currentLocale } = useTranslation();
  const { currentWorkspace } = useWorkspace();
  const currency = currentWorkspace?.currency ?? "USD";
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const inWords = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options);
    return {
      locale,
      date: inWords({ dateStyle: "medium" }),
      range: inWords({ day: "numeric", month: "long", year: "numeric" }),
      month: inWords({ month: "long", year: "numeric" }),
      quarter: inWords({ year: "numeric" }),
      year: inWords({ year: "numeric" }),
      shortDate: inWords({ day: "numeric", month: "short" }),
      shortMonth: inWords({ month: "short" }),
      number: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
      percent: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }),
      shortHours: new Intl.NumberFormat(locale, {
        style: "unit",
        unit: "hour",
        unitDisplay: "narrow",
        maximumFractionDigits: 1,
      }),
      compact: new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }),
      money: new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }),
      shortMoney: new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        notation: "compact",
        maximumFractionDigits: 0,
      }),
    };
  }, [currentLocale, currency]);
};

/** "November 1 – 30, 2026" */
export const useDaysText = () => {
  const { range } = useFormats();
  return useCallback(
    ({ start, end }: TReportDays) =>
      start === end ? range.format(parseDay(start)) : range.formatRange(parseDay(start), parseDay(end)),
    [range]
  );
};

export const useDayText = () => {
  const { range } = useFormats();
  return useCallback((day: string) => range.format(parseDay(day)), [range]);
};

const HOUR = 60;

/** A number the way its kind is written: hours, a share, a count, or money in the workspace's own currency. */
export const useNumberText = () => {
  const { number, percent, money } = useFormats();
  const formatDuration = useDuration();
  return useCallback(
    (kind: TReportFieldKind, value: number | null | undefined) => {
      if (value === null || value === undefined) return NOTHING;
      if (kind === "minutes") return formatDuration(value);
      if (kind === "hours") return formatDuration(value * HOUR);
      if (kind === "money") return money.format(value);
      return (kind === "share" ? percent : number).format(value);
    },
    [formatDuration, money, number, percent]
  );
};

/** The same for tight spots in a chart: "10.5h", "1.2K". */
export const useShortNumberText = () => {
  const { shortHours, compact, shortMoney } = useFormats();
  const getNumberText = useNumberText();
  return useCallback(
    (kind: TReportFieldKind, value: number | null | undefined) => {
      if (value && kind === "minutes" && value >= HOUR) return shortHours.format(value / HOUR);
      if (value && kind === "count" && value >= 10_000) return compact.format(value);
      if (value && kind === "money" && Math.abs(value) >= 10_000) return shortMoney.format(value);
      return getNumberText(kind, value);
    },
    [compact, getNumberText, shortHours, shortMoney]
  );
};

export const isAmounts = (value: unknown): value is TAmount[] =>
  Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "currency" in item);

/** An amount in each currency, because different ones are never added up. */
export const useAmountTexts = () => {
  const { locale } = useFormats();
  return useCallback(
    (amounts: TAmount[]) => amounts.map(({ amount, currency }) => formatCurrency(amount, currency, locale)),
    [locale]
  );
};

/** What's in a cell, in the reader's language. */
export const useCellText = () => {
  const { t } = useTranslation();
  const { date } = useFormats();
  const getNumberText = useNumberText();
  const getAmountTexts = useAmountTexts();
  return useCallback(
    (kind: TReportFieldKind, value: TReportCell | undefined): string => {
      if (value === null || value === undefined || value === "") return NOTHING;
      if (isAmounts(value)) return getAmountTexts(value).join(" + ") || NOTHING;
      if (Array.isArray(value)) return value.join(", ") || NOTHING;
      if (typeof value === "boolean") return t(value ? "reports.values.yes" : "reports.values.no");
      if (typeof value === "number") return getNumberText(kind, value);
      if (kind === "date") return date.format(parseDay(value));
      return CHOICE_KINDS.has(kind) ? t(`reports.values.${kind}.${value}`) : value;
    },
    [t, date, getAmountTexts, getNumberText]
  );
};

const QUARTER = 3;
const NOTHING_LABELS: Partial<Record<string, string>> = {
  client: "reports.values.no_client",
  project: "reports.values.no_project",
  person: "reports.values.nobody",
};

/** The name of a row or a bar: a client, a week, a priority, or what's missing when there's none. */
export const useKeyText = () => {
  const { t } = useTranslation();
  const formats = useFormats();
  return useCallback(
    (field: { key: string; kind: TReportFieldKind }, key: TReportKey, name: string | null, isShort = false): string => {
      if (typeof key === "boolean")
        return `${t(`reports.fields.${field.key}`)}: ${t(key ? "reports.values.yes" : "reports.values.no")}`;
      if (key === null) return t(NOTHING_LABELS[field.kind] ?? "reports.values.none");
      if (field.kind === "time") {
        const day = parseDay(key);
        const quarter = `Q${Math.floor(day.getMonth() / QUARTER) + 1}`;
        const texts: Record<string, () => string> = {
          day: () => (isShort ? formats.shortDate : formats.date).format(day),
          week: () =>
            isShort ? formats.shortDate.format(day) : t("reports.values.week_of", { date: formats.date.format(day) }),
          month: () => (isShort ? formats.shortMonth : formats.month).format(day),
          quarter: () => (isShort ? quarter : `${quarter} ${formats.year.format(day)}`),
          year: () => formats.year.format(day),
        };
        return texts[field.key]?.() ?? key;
      }
      if (CHOICE_KINDS.has(field.kind)) return t(`reports.values.${field.kind}.${key}`);
      return name ?? key;
    },
    [t, formats]
  );
};

/** What a field is, also for parts of time, which are no columns. */
export const getField = (source: TReportSource | undefined, key: string): { key: string; kind: TReportFieldKind } => ({
  key,
  kind: isTimeGroup(key) ? "time" : (getColumn(source, key)?.kind ?? "text"),
});

/** The names of a row, from the first split to its own: ["Riverside", "November 2026"]. */
export const useRowNames = (source: TReportSource | undefined, groups: string[]) => {
  const getKeyText = useKeyText();
  return useCallback(
    ({ keys, names }: Pick<TReportRow, "keys" | "names">) =>
      groups
        .slice(0, keys.length)
        .map((group, index) => getKeyText(getField(source, group), keys[index], names[index])),
    [getKeyText, groups, source]
  );
};

/** What a chart of a report shows, such as "Hours by client". */
export const useChartName = () => {
  const { t } = useTranslation();
  return useCallback(
    ({ chart, groups }: Pick<TReportDefinition, "chart" | "groups">) => {
      if (!chart.column) return "";
      const number = t(`reports.fields.${chart.column}`);
      const splits =
        chart.kind === "number" ? [] : groups.slice(0, chart.kind === "stacked" || chart.kind === "line" ? 2 : 1);
      return splits.reduce(
        (title, group) => t("reports.chart.title", { number: title, split: t(`reports.chart.by.${group}`) }),
        number
      );
    },
    [t]
  );
};

/** What a new report is called until someone names it: after its start, or after what they made of it. */
export const useStartedName = () => {
  const { t } = useTranslation();
  const getChartName = useChartName();
  return useCallback(
    (definition: TReportDefinition, start: { name: string; definition: TReportDefinition }) => {
      const { source, date, groups, columns, chart } = definition;
      const kept = new Set(definition.filters.map((filter) => JSON.stringify(filter)));
      const isStart =
        source === start.definition.source &&
        date === start.definition.date &&
        groups.join() === start.definition.groups.join() &&
        // More filters make it smaller, and it's still the same report
        getFinished(start.definition).filters.every((filter) => kept.has(JSON.stringify(filter)));
      if (isStart) return start.name;
      // A split report has numbers only
      const name =
        groups.length > 0 && getChartName({ groups, chart: { kind: "line", column: chart.column ?? columns[0] } });
      return name || t(`reports.source.${source}`);
    },
    [getChartName, t]
  );
};

// Filters

const THINGS = ["client", "project", "person"] as const;
type TThing = (typeof THINGS)[number];

export const isThing = (kind: TReportFieldKind): kind is TThing => (THINGS as readonly string[]).includes(kind);

// Not "none", because that is a priority
const NO_VALUE = "__nothing__";
/** Pickers need a text for every value, and null stands for nothing. */
export const toPicked = (value: string | null) => value ?? NO_VALUE;
export const fromPicked = (value: string) => (value === NO_VALUE ? null : value);

/** What a filter can be set to, with nothing last: no client, nobody, no priority. */
export const useFilterChoices = () => {
  const { t } = useTranslation();
  return useCallback(
    (kind: TReportFieldKind, values: TReportValues, canBeNothing = true): { value: string; label: string }[] => {
      const nothing = { value: NO_VALUE, label: t(NOTHING_LABELS[kind] ?? "reports.values.none") };
      if (isThing(kind)) {
        const things = values[kind].map(({ id, name }) => ({ value: id, label: name }));
        return kind === "project" || !canBeNothing ? things : [...things, nothing];
      }
      if (kind === "label") return [...values.label.map((label) => ({ value: label, label })), nothing];
      if (kind === "state") return values.state.map((label) => ({ value: label, label }));
      const choices = values[kind as "priority" | "state_group" | "health"] ?? [];
      return [
        ...choices.map((value) => ({ value, label: t(`reports.values.${kind}.${value}`) })),
        ...(kind === "health" ? [nothing] : []),
      ];
    },
    [t]
  );
};

/** What to call a value of a filter, also one that's out of this person's reach. */
export const useFilterValueText = () => {
  const { t } = useTranslation();
  const getChoices = useFilterChoices();
  return useCallback(
    (kind: TReportFieldKind, values: TReportValues, value: string | null) => {
      const choice = getChoices(kind, values).find((item) => item.value === toPicked(value));
      if (choice) return choice.label;
      return isThing(kind) ? t(`reports.filter.hidden_${kind}`) : (value ?? t("reports.values.none"));
    },
    [getChoices, t]
  );
};

const MOST_NAMES = 2;

/** A filter in a few words, such as "Client: Riverside, Harbor +2". */
export const useFilterText = () => {
  const { t } = useTranslation();
  const getValueText = useFilterValueText();
  const getCellText = useCellText();
  return useCallback(
    (filter: TReportFilter, kind: TReportFieldKind, values: TReportValues) => {
      const { field, op, value } = filter;
      const label = t(`reports.fields.${field}`);
      if (Array.isArray(value)) {
        const names = value.slice(0, MOST_NAMES).map((item) => getValueText(kind, values, item));
        const rest = value.length - names.length;
        const text = [names.join(", "), ...(rest > 0 ? [t("reports.filter.more", { count: rest })] : [])].join(" ");
        return t(op === "is_not" ? "reports.filter.chip_is_not" : "reports.filter.chip_is", {
          field: label,
          value: text,
        });
      }
      const chips: Record<string, string> = {
        is: "chip_is",
        contains: "chip_contains",
        more: kind === "date" ? "chip_after" : "chip_more",
        less: kind === "date" ? "chip_before" : "chip_less",
        empty: "chip_empty",
        not_empty: "chip_not_empty",
      };
      return t(`reports.filter.${chips[op]}`, { field: label, value: getCellText(kind, value) });
    },
    [getCellText, getValueText, t]
  );
};

/** The name of a weekday, where Monday is 0. */
export const useWeekday = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (weekday: number) =>
      // January 1, 2024 was a Monday
      new Intl.DateTimeFormat(getIntlLocale(currentLocale), { weekday: "long" }).format(new Date(2024, 0, 1 + weekday)),
    [currentLocale]
  );
};

const SOURCES = ["hours", "work_items", "projects", "clients"];
const FIELDS = [
  "date client project person project_lead made_by work_item note is_billable is_late is_shared is_archived",
  "state state_group priority label health start_date due_date created_at completed_at monthly_hours",
  "day week month quarter year minutes billable_minutes billable_share entries open_count done_count done_share",
  "late_count waiting_count worth earned cost profit margin price_per_hour invoiced to_invoice unpaid",
]
  .join(" ")
  .split(" ");
const CHOICES = {
  priority: ["urgent", "high", "medium", "low", "none"],
  state_group: ["backlog", "unstarted", "started", "completed", "cancelled"],
  health: ["on_track", "at_risk", "off_track"],
};

/** The words of a file, because the server only knows them in English. */
export const useFileWords = (): Record<string, string> => {
  const { t } = useTranslation();
  return useMemo(
    () =>
      Object.fromEntries([
        ...SOURCES.map((key) => [key, t(`reports.source.${key}`)]),
        ...FIELDS.map((key) => [key, t(`reports.fields.${key}`)]),
        ...Object.entries(CHOICES).flatMap(([kind, choices]) =>
          choices.map((choice) => [`${kind}.${choice}`, t(`reports.values.${kind}.${choice}`)])
        ),
        ...Object.entries(NOTHING_LABELS).map(([kind, label = ""]) => [`none.${kind}`, t(label)]),
        ...["none", "yes", "no", "total"].map((key) => [key, t(`reports.values.${key}`)]),
        // For a filter by something this person can't see
        ...THINGS.map((kind) => [`hidden.${kind}`, t(`reports.filter.hidden_${kind}`)]),
      ]),
    [t]
  );
};
