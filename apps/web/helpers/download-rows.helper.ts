/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { download, generateCsv, mkConfig } from "export-to-csv";

export type TDownloadColumn<TRow> = { label: string; value: (row: TRow) => string | number };

// Text a spreadsheet app would run as a formula: "=SUM(A1)" and "-1+2" match, "Back on Monday" doesn't
// https://regex101.com/?flavor=javascript&regex=%5E%5B%3D%2B%5C-%40%5Ct%5Cr%5D&flags=gm&testString=%3DSUM(A1)%0A-1%2B2%0ABack%20on%20Monday
const FORMULA = /^[=+\-@\t\r]/;

/** Anyone on the team can write a note, so none of them may run in a spreadsheet. */
export const toPlainText = (value: string): string => (FORMULA.test(value) ? `'${value}` : value);

/** Rows as a CSV file. */
export const downloadRows = <TRow>(filename: string, rows: TRow[], columns: TDownloadColumn<TRow>[]): void => {
  const config = mkConfig({
    filename,
    columnHeaders: columns.map(({ label }, index) => ({ key: String(index), displayLabel: label })),
  });
  const cells = rows.map((row) =>
    Object.fromEntries(
      columns.map(({ value }, index) => {
        const cell = value(row);
        return [String(index), typeof cell === "string" ? toPlainText(cell) : cell];
      })
    )
  );
  download(config)(generateCsv(config)(cells));
};
