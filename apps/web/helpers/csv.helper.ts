/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { download, generateCsv, mkConfig } from "export-to-csv";

/** Spreadsheet apps run text that starts like a formula, and anyone on the team can write a note. */
const plainText = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

export type TCsvColumn<T> = { label: string; value: (row: T) => string | number };

/** Save rows as a CSV file that opens in any spreadsheet app. */
export const downloadCsv = <T>(filename: string, columns: TCsvColumn<T>[], rows: T[]) => {
  const config = mkConfig({
    filename,
    columnHeaders: columns.map(({ label }, index) => ({ key: String(index), displayLabel: label })),
  });
  const cells = rows.map((row) =>
    Object.fromEntries(
      columns.map(({ value }, index) => {
        const cell = value(row);
        return [String(index), typeof cell === "string" ? plainText(cell) : cell];
      })
    )
  );
  download(config)(generateCsv(config)(cells));
};
