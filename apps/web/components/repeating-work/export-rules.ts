/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { download, generateCsv, mkConfig } from "export-to-csv";
// plane imports
import type { TRepeatRule } from "@plane/types";
// hooks
import { loadAllRules } from "@/hooks/use-repeating-work";

// The first character of a text that spreadsheet apps would run as a formula. Matches "=1+1" and "-5"; rejects "Report".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%3D%2B%5C-%40%5Ct%5Cr%5D&flags=gm&testString=%3D1%2B1%0A-5%0AReport
const FORMULA_START = /^[=+\-@\t\r]/;

const plainText = (value: string): string => (FORMULA_START.test(value) ? `'${value}` : value);

type TColumn = { label: string; value: (rule: TRepeatRule) => string };

/** Every rule of a project as a CSV file, one row each. */
export const exportRules = async (
  workspaceSlug: string,
  projectId: string,
  projectKey: string,
  columns: readonly TColumn[]
): Promise<void> => {
  const rules = await loadAllRules(workspaceSlug, projectId);
  const config = mkConfig({
    filename: `${projectKey}-repeating-work`,
    columnHeaders: columns.map(({ label }, index) => ({ key: String(index), displayLabel: label })),
  });
  const rows = rules.map((rule) =>
    Object.fromEntries(columns.map(({ value }, index) => [String(index), plainText(value(rule))]))
  );
  download(config)(generateCsv(config)(rows));
};
