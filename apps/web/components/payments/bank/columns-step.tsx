/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// components
import { CurrencySelect } from "@/components/global/currency-select";
// local imports
import type { TStatement, TStatementColumns } from "./read-statement";

const ROWS_TO_SHOW = 4;
const NONE = "none";
const ALL = "all";

type Props = {
  statement: TStatement;
  columns: TStatementColumns;
  currency: string;
  onChange: (columns: TStatementColumns) => void;
  onChangeCurrency: (currency: string) => void;
};

/** The first rows of the file, and a question about each column we need. */
export function ColumnsStep({ statement, columns, currency, onChange, onChangeCurrency }: Props) {
  const { titles, rows } = statement;
  // hooks
  const { t } = useTranslation();
  // derived values
  const shown = rows.slice(0, ROWS_TO_SHOW);
  const count = Math.max(titles?.length ?? 0, ...shown.map(({ length }) => length));
  const names = Array.from(
    { length: count },
    (_, column) => titles?.[column] || t("payments.bank.column", { number: column + 1 })
  );
  const options = names.map((label, column) => ({ value: String(column), label }));
  const [firstText] = columns.texts;

  const renderSelect = (field: "date" | "amount" | "out") => (
    <SelectField
      size="lg"
      label={t(`payments.bank.${field}`)}
      options={field === "out" ? [{ value: NONE, label: t("payments.bank.none") }, ...options] : options}
      value={columns[field] === undefined ? (field === "out" ? NONE : null) : String(columns[field])}
      onValueChange={(value) => onChange({ ...columns, [field]: !value || value === NONE ? undefined : Number(value) })}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <div
        role="region"
        aria-label={t("payments.bank.columns_description")}
        // A wide file scrolls, so the keyboard needs to reach it
        // oxlint-disable-next-line jsx_a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-subtle outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        <table className="w-full text-start text-body-xs-regular text-secondary">
          <thead className="bg-layer-2">
            <tr>
              {names.map((name, column) => (
                <th
                  // oxlint-disable-next-line react/no-array-index-key -- the columns stay in place
                  key={column}
                  scope="col"
                  className="px-3 py-2 text-start font-medium whitespace-nowrap text-primary"
                >
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {shown.map((row, index) => (
              // eslint-disable-next-line react/no-array-index-key
              <tr key={index}>
                {names.map((_, column) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <td key={column} className="max-w-60 truncate px-3 py-2">
                    {row[column]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {renderSelect("date")}
        {renderSelect("amount")}
        {renderSelect("out")}
        <SelectField
          size="lg"
          label={t("payments.bank.text")}
          options={[{ value: ALL, label: t("payments.bank.all_text") }, ...options]}
          value={columns.texts.length === 1 ? String(firstText) : ALL}
          onValueChange={(value) =>
            onChange({ ...columns, texts: !value || value === ALL ? statement.columns.texts : [Number(value)] })
          }
        />
        <CurrencySelect label={t("payments.bank.currency")} value={currency} onChange={onChangeCurrency} />
      </div>
    </div>
  );
}
