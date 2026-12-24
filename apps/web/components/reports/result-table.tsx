/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@makeplane/propel/components/table";
import type { TableHeadSort } from "@makeplane/propel/components/table";
import { useTranslation } from "@plane/i18n";
import type {
  TReportDefinition,
  TReportFieldKind,
  TReportKey,
  TReportResult,
  TReportResultColumn,
  TReportRow,
  TReportSource,
  TReportSourceKey,
} from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import {
  getColumn,
  hasRecords,
  isAmounts,
  NOTHING,
  useAmountTexts,
  useCellText,
  useFieldLabel,
  useRowNames,
} from "./helper";

// How far a row moves in for each split above it
const INDENTS: Record<number, string> = { 1: "", 2: "ps-4", 3: "ps-8" };

const NAME_KINDS: Record<TReportSourceKey, TReportFieldKind> = {
  hours: "work_item",
  work_items: "work_item",
  projects: "project",
  clients: "client",
};

const NUMBER_CLASS_NAME =
  "rounded-xs text-end tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong";

type Props = {
  source: TReportSource;
  /** What these numbers were asked with, for the way they're sorted */
  sort: TReportDefinition["sort"];
  result: TReportResult;
  onSort?: (sort: TReportDefinition["sort"]) => void;
  /** Look at what's behind a number. Without names it's the total. */
  onPick: (keys: TReportKey[], names: string[], column: string) => void;
};

function AmountLines({ texts }: { texts: string[] }) {
  return texts.map((text) => (
    <span key={text} className="block">
      {text}
    </span>
  ));
}

/** The numbers of a report. The first column stays in place when the rest scrolls sideways. */
export function ResultTable(props: Props) {
  const { source, sort, result, onSort, onPick } = props;
  // hooks
  const { t } = useTranslation();
  const getCellText = useCellText();
  const getAmountTexts = useAmountTexts();
  const getFieldLabel = useFieldLabel();
  const getRowNames = useRowNames(source, result.groups);
  // derived values
  const { groups, columns, rows, totals } = result;
  const isSplit = groups.length > 0;
  // An amount this person can't see isn't in the source, and still keeps its place
  const numbers = columns.filter(
    ({ key, kind }) => kind === "money" || kind === "share" || getColumn(source, key)?.is_number
  );
  // The column that says which record a row is, and opens it
  const nameColumn = columns.find(({ kind }) => kind === NAME_KINDS[source.key]) ?? columns[0];
  // A record of hours or work is its own number, so there's nothing behind it
  const canPickRows = isSplit || source.names_rows;

  const getSort = (key: string): TableHeadSort => {
    if (sort.column !== key) return "none";
    return sort.descending ? "desc" : "asc";
  };

  /** Numbers start with the highest, names with A. A third time goes back to the best order. */
  const handleSort = (key: string, isNumber: boolean) => {
    const order = isNumber ? ["none", "desc", "asc"] : ["none", "asc", "desc"];
    const next = order[(order.indexOf(getSort(key)) + 1) % order.length];
    onSort?.(next === "none" ? {} : { column: key, descending: next === "desc" });
  };

  const renderNumber = (column: TReportResultColumn, row: TReportRow | undefined) => {
    const value = row ? row.values[column.key] : totals[column.key];
    if (column.is_hidden)
      return (
        <span className="text-placeholder" title={t("reports.result.hidden")}>
          <span aria-hidden>{NOTHING}</span>
          <span className="sr-only">{t("reports.result.hidden")}</span>
        </span>
      );
    const text = getCellText(column.kind, value);
    // One line for each currency
    const shown = isAmounts(value) && value.length > 1 ? <AmountLines texts={getAmountTexts(value)} /> : text;
    const isLoss = isAmounts(value) ? value.some(({ amount }) => Number(amount) < 0) : Number(value) < 0;
    if (!value || text === NOTHING || (row && !canPickRows) || !hasRecords(column.key))
      return <span className={cn("tabular-nums", isLoss && "text-danger-primary")}>{shown}</span>;
    const names = getNames(row);
    return (
      <button
        type="button"
        aria-label={t("reports.result.behind", {
          name: names.join(", ") || t("reports.values.total"),
          column: getFieldLabel(column.key),
          value: text,
        })}
        onClick={() => onPick(row?.keys ?? [], names, column.key)}
        className={cn(NUMBER_CLASS_NAME, isLoss && "text-danger-primary")}
      >
        {shown}
      </button>
    );
  };

  const getNames = (row: TReportRow | undefined): string[] => {
    if (!row) return [];
    return isSplit ? getRowNames(row) : [getCellText(nameColumn.kind, row.values[nameColumn.key])];
  };

  const renderCell = (column: TReportResultColumn, row: TReportRow) => {
    const isNumber = numbers.includes(column);
    if (isNumber || column.is_hidden) return renderNumber(column, row);
    const text = getCellText(column.kind, row.values[column.key]);
    if (column !== nameColumn || !row.url || text === NOTHING) return <span title={text}>{text}</span>;
    return (
      <Link
        href={row.url}
        title={text}
        className="rounded-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset"
      >
        {text}
      </Link>
    );
  };

  return (
    <Table variant="table">
      <TableHeader>
        <TableRow>
          {isSplit && <TableHead pinned="start" label={groups.map(getFieldLabel).join(" › ")} />}
          {columns.map((column, index) => {
            const isNumber = numbers.includes(column);
            return (
              <TableHead
                key={column.key}
                pinned={!isSplit && index === 0 ? "start" : "none"}
                align={isNumber ? "end" : "start"}
                sortable={Boolean(onSort) && getColumn(source, column.key)?.can_sort && !column.is_hidden}
                sort={getSort(column.key)}
                onSort={() => handleSort(column.key, isNumber)}
              >
                {/* As a label it would sit in the middle when it's a button, and get cut off */}
                <span className={cn("flex-1 whitespace-nowrap", isNumber ? "text-end" : "text-start")}>
                  {getFieldLabel(column.key)}
                </span>
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const isSubtotal = isSplit && row.level < groups.length;
          return (
            <TableRow key={row.id ?? JSON.stringify(row.keys)}>
              {isSplit && (
                <TableCell pinned="start" padding="cell">
                  <span
                    className={cn("block max-w-48 truncate md:max-w-96", INDENTS[row.level], {
                      "font-semibold text-primary": isSubtotal && row.level === 1,
                      "font-medium": isSubtotal && row.level > 1,
                    })}
                    title={getNames(row).join(", ")}
                  >
                    {getNames(row).at(-1)}
                  </span>
                </TableCell>
              )}
              {columns.map((column, index) => (
                <TableCell
                  key={column.key}
                  pinned={!isSplit && index === 0 ? "start" : "none"}
                  padding="cell"
                  align={numbers.includes(column) ? "end" : "start"}
                >
                  <span
                    className={cn("block", {
                      // Cutting off a number would also cut off the line around the one that has the focus
                      "max-w-40 truncate md:max-w-80": !numbers.includes(column),
                      "font-semibold text-primary": isSubtotal && row.level === 1,
                    })}
                  >
                    {renderCell(column, row)}
                  </span>
                </TableCell>
              ))}
            </TableRow>
          );
        })}
        {numbers.length > 0 && (
          <TableRow section>
            {isSplit && (
              <TableCell pinned="start" padding="cell">
                <span className="font-semibold text-primary">{t("reports.values.total")}</span>
              </TableCell>
            )}
            {columns.map((column, index) => {
              const isFirst = !isSplit && index === 0;
              return (
                <TableCell
                  key={column.key}
                  pinned={isFirst ? "start" : "none"}
                  padding="cell"
                  align={numbers.includes(column) ? "end" : "start"}
                >
                  <span className="font-semibold text-primary">
                    {numbers.includes(column) ? renderNumber(column, undefined) : isFirst && t("reports.values.total")}
                  </span>
                </TableCell>
              );
            })}
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}
