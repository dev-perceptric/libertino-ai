/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TClientReportContent, TClientReportCopy, TClientReportPart } from "@plane/types";

/** Everything someone can hide or show again: "invoices:<id>". The server calls them the same. */
export const getHideKey = (part: Pick<TClientReportPart, "key">, id: string): string => `${part.key}:${id}`;

const withoutAmounts = (part: TClientReportPart): TClientReportPart =>
  part.key === "hours"
    ? {
        ...part,
        budgets: part.budgets.map(({ currency: _currency, ...budget }) => ({
          ...budget,
          lines: budget.lines.map(({ money: _money, ...line }) => line),
        })),
      }
    : part;

/** A draft as one of the two groups of readers gets it. What's hidden is still in it, so it can come back. */
export const getCopy = (content: TClientReportContent, copy: TClientReportCopy): TClientReportContent => ({
  ...content,
  parts: content.parts.flatMap((part) => {
    if (part.is_hidden) return [];
    if (copy === "full") return [part];
    return part.key === "invoices" ? [] : [withoutAmounts(part)];
  }),
});

export const getReportsUrl = (workspaceSlug: string): string => `/${workspaceSlug}/reports/client-reports/`;

export const getClientReportUrl = (workspaceSlug: string, reportId: string): string =>
  `${getReportsUrl(workspaceSlug)}${reportId}/`;
