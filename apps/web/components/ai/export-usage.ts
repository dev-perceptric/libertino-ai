/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { download, generateCsv, mkConfig } from "export-to-csv";
// plane imports
import type { TAIUsageRow } from "@plane/types";

const FORMULA_STARTS = new Set(["=", "+", "-", "@", "\t", "\r"]);

/** Spreadsheet apps run text that starts like a formula, and people pick their own name. */
const plainText = (value: string) => (FORMULA_STARTS.has(value.charAt(0)) ? `'${value}` : value);

type TColumn = { label: string; value: (row: TAIUsageRow) => string | number };

/** One row for each person and kind of help in this month. */
export const exportUsage = (filename: string, rows: TAIUsageRow[], columns: TColumn[]): void => {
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
