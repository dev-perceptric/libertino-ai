/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TBudgetDetail, TBudgetLine, TBudgetSection } from "@plane/types";

/** One list of titles and lines. A line belongs to the nearest title above it. */
export type TLineRow = { key: string; section: TBudgetSection } | { key: string; line: TBudgetLine };

export const isSection = (row: TLineRow) => "section" in row;

/** Lines without a section come first, so they're never mistaken for part of one. */
export const toRows = ({ sections, lines }: Pick<TBudgetDetail, "sections" | "lines">): TLineRow[] => {
  const linesIn = (sectionId: string | null) =>
    lines.filter((line) => line.section_id === sectionId).map((line) => ({ key: line.id, line }));
  return [...linesIn(null), ...sections.flatMap((section) => [{ key: section.id, section }, ...linesIn(section.id)])];
};

const endOfSection = (rows: TLineRow[], start: number) => {
  const next = rows.findIndex((row, index) => index > start && isSection(row));
  return next < 0 ? rows.length : next;
};

/** Put a row above or below another one. A title takes its lines along. */
export const moveRow = (rows: TLineRow[], key: string, targetKey: string, edge: "top" | "bottom"): TLineRow[] => {
  const start = rows.findIndex((row) => row.key === key);
  if (start < 0) return rows;
  const takesLines = isSection(rows[start]);
  const block = rows.slice(start, takesLines ? endOfSection(rows, start) : start + 1);
  const rest = rows.filter((row) => !block.includes(row));
  const target = rest.findIndex((row) => row.key === targetKey);
  if (target < 0) return rows;

  let place = edge === "top" ? target : target + 1;
  if (takesLines) {
    // Between two sections, so it never splits one
    const head = rest.slice(0, target + 1).reduce((found, row, index) => (isSection(row) ? index : found), -1);
    const first = rest.findIndex(isSection);
    if (head < 0) place = first < 0 ? rest.length : first;
    else place = edge === "top" && head === target ? head : endOfSection(rest, head);
  }
  return [...rest.slice(0, place), ...block, ...rest.slice(place)];
};

/** The same with a menu: one step up or down. Nothing when it's at the end already. */
export const stepRow = (rows: TLineRow[], key: string, step: -1 | 1): TLineRow[] | undefined => {
  const start = rows.findIndex((row) => row.key === key);
  const edge = step < 0 ? "top" : "bottom";
  if (start >= 0 && isSection(rows[start])) {
    const heads = rows.filter(isSection);
    const other = heads[heads.findIndex((row) => row.key === key) + step];
    return other && moveRow(rows, key, other.key, edge);
  }
  const other = rows[start + step];
  return other && moveRow(rows, key, other.key, edge);
};

export const toOrder = (rows: TLineRow[]) => {
  let sectionId: string | null = null;
  const order: { sections: string[]; lines: { id: string; section_id: string | null }[] } = { sections: [], lines: [] };
  for (const row of rows) {
    if ("section" in row) {
      sectionId = row.section.id;
      order.sections.push(sectionId);
    } else order.lines.push({ id: row.line.id, section_id: sectionId });
  }
  return order;
};
