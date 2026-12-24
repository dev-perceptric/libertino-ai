/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@makeplane/propel/components/table";
import { useTranslation } from "@plane/i18n";
import type { TAnswer, TAnswerCell, TAnswerColumn, TAnswerRow } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { NOTHING } from "@/components/reports/helper";
import useSize from "@/hooks/use-window-size";
// local imports
import { isAmount, isNumberColumn, useAnswerCell } from "./helper";

const PHONE_WIDTH = 768;
const LINK =
  "rounded-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset";

/** The one number a row is about, which stands out on a phone. */
const MAIN_COLUMNS: Record<TAnswer["key"], string> = {
  profit: "profit",
  client_profit: "profit",
  budgets: "left_minutes",
  ready: "amount",
  owes: "left",
  longer: "over",
  client_hours: "minutes",
  client_work: "minutes",
  workload: "free",
  billed: "share",
  missing: "missing",
  own_time: "minutes",
};

const WORK = "work";
/** What to call a row about nothing: hours on no work item, or work for no client. */
const NOTHING_NAMES: Record<string, string> = { [WORK]: "time_weeks.work.no_item", client: "time.report.no_client" };
/** What each row is called. */
const NAME_COLUMNS: Partial<Record<TAnswer["key"], string>> = { client_hours: WORK, own_time: WORK };

export type TPickNumber = (number: { row: string; column: string; name: string; currency?: string }) => void;

type Props = { answer: TAnswer; onPick: TPickNumber };

/** The rows behind the sentence. On a phone each row is a card. */
export function AnswerTable({ answer, onPick }: Props) {
  // hooks
  const { t } = useTranslation();
  const getCellText = useAnswerCell();
  const [width = 0] = useSize();
  // derived values
  const { key, columns, rows, totals } = answer;
  const isFilled = ({ key: column }: TAnswerColumn) =>
    [...rows.map(({ cells }) => cells), ...totals].some(
      (cells) => cells[column] !== undefined && cells[column] !== null
    );
  const nameKey = NAME_COLUMNS[key] ?? columns[0]?.key;
  const name = columns.find((column) => column.key === nameKey);
  // The name comes first, and a column that's empty all the way down says nothing
  const others = columns.filter((column) => column !== name && isFilled(column));
  if (!rows.length || !name) return null;

  const getRowName = ({ cells }: TAnswerRow) =>
    cells[name.key] || !NOTHING_NAMES[name.key] ? getCellText(name.kind, cells[name.key]) : t(NOTHING_NAMES[name.key]);

  const renderValue = (column: TAnswerColumn, value: TAnswerCell, row?: TAnswerRow): ReactNode => {
    const text = getCellText(column.kind, value);
    // Less than nothing left, a loss, or late
    const amount = Number(isAmount(value) ? value.amount : value);
    const isLate = column.key === "days_late" ? amount > 0 : amount < 0;
    const className = cn("tabular-nums", isLate && "text-danger-primary");
    if (!column.has_records || !value || text === NOTHING) return <span className={className}>{text}</span>;
    const rowName = row ? getRowName(row) : t("answers.total");
    return (
      <button
        type="button"
        aria-label={t("reports.result.behind", {
          name: rowName,
          column: t(`answers.column.${column.key}`),
          value: text,
        })}
        onClick={() =>
          onPick({
            row: row?.key ?? "",
            column: column.key,
            name: rowName,
            currency: isAmount(value) ? value.currency : undefined,
          })
        }
        className={cn(className, LINK)}
      >
        {text}
      </button>
    );
  };

  const renderName = (row: TAnswerRow) => {
    const { url, flag } = row;
    const text = getRowName(row);
    return (
      <span className="flex min-w-0 items-center gap-2">
        {url ? (
          <Link href={url} title={text} className={cn("truncate font-medium text-primary", LINK)}>
            {text}
          </Link>
        ) : (
          <span title={text} className="truncate font-medium text-primary">
            {text}
          </span>
        )}
        {flag && key === "workload" && (
          <span className="shrink-0">
            <Badge variant={flag === "over" ? "danger" : "neutral"} size="xs" label={t(`answers.flag.${flag}`)} />
          </span>
        )}
      </span>
    );
  };

  const renderScope = () => {
    const { seen, all } = answer.scope;
    return seen < all && <p className="text-body-xs-regular text-tertiary">{t("answers.scope", { seen, all })}</p>;
  };

  if (width < PHONE_WIDTH) {
    const main = others.find((column) => column.key === MAIN_COLUMNS[key]);
    const rest = others.filter((column) => column !== main);
    return (
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-2 rounded-lg border border-subtle p-3">
              <div className="flex items-start justify-between gap-3 text-body-sm-medium">
                {renderName(row)}
                {main && <span className="shrink-0 text-primary">{renderValue(main, row.cells[main.key], row)}</span>}
              </div>
              <dl className="flex flex-col gap-1 text-body-xs-regular">
                {rest
                  .filter((column) => getCellText(column.kind, row.cells[column.key]) !== NOTHING)
                  .map((column) => (
                    <div key={column.key} className="flex items-baseline justify-between gap-4">
                      <dt className="shrink-0 text-tertiary">{t(`answers.column.${column.key}`)}</dt>
                      <dd className="min-w-0 text-end break-words text-secondary">
                        {renderValue(column, row.cells[column.key], row)}
                      </dd>
                    </div>
                  ))}
              </dl>
            </li>
          ))}
          {main &&
            totals.map((total) => (
              <li
                key={String(isAmount(total[main.key]) ? (total[main.key] as { currency: string }).currency : "total")}
                className="flex items-baseline justify-between gap-3 px-3 py-1 text-body-sm-semibold text-primary"
              >
                <span>{t("answers.total")}</span>
                {renderValue(main, total[main.key])}
              </li>
            ))}
        </ul>
        {renderScope()}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Table variant="table">
        <TableHeader>
          <TableRow>
            <TableHead pinned="start" label={t(`answers.column.${name.key}`)} />
            {others.map((column) => (
              <TableHead key={column.key} align={isNumberColumn(column) ? "end" : "start"}>
                <span className={cn("flex-1 whitespace-nowrap", isNumberColumn(column) ? "text-end" : "text-start")}>
                  {t(`answers.column.${column.key}`)}
                </span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell pinned="start" padding="cell">
                <span className="block max-w-96">{renderName(row)}</span>
              </TableCell>
              {others.map((column) => (
                <TableCell key={column.key} padding="cell" align={isNumberColumn(column) ? "end" : "start"}>
                  <span
                    className={cn("block", !isNumberColumn(column) && "max-w-64 truncate")}
                    title={isNumberColumn(column) ? undefined : getCellText(column.kind, row.cells[column.key])}
                  >
                    {renderValue(column, row.cells[column.key], row)}
                  </span>
                </TableCell>
              ))}
            </TableRow>
          ))}
          {totals.map((total) => {
            const amount = Object.values(total).find(isAmount);
            return (
              <TableRow key={amount?.currency ?? "total"} section>
                <TableCell pinned="start" padding="cell">
                  <span className="font-semibold text-primary">{t("answers.total")}</span>
                </TableCell>
                {others.map((column) => (
                  <TableCell key={column.key} padding="cell" align={isNumberColumn(column) ? "end" : "start"}>
                    <span className="font-semibold text-primary">
                      {total[column.key] !== undefined && renderValue(column, total[column.key])}
                    </span>
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {renderScope()}
    </div>
  );
}
