/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TChartRow } from "@plane/types";

const MAX_BUDGETS = 6;

/** Budgets that need a look, each with why and a link to it. */
export function AttentionList({ rows, hasBudgets }: { rows: TChartRow[]; hasBudgets: boolean }) {
  const { t } = useTranslation();

  if (!rows.length)
    return (
      <p className="text-body-xs-regular text-tertiary">
        {t(hasBudgets ? "answers.sentence.budgets.fine" : "answers.sentence.budgets.no_budgets")}
      </p>
    );
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-subtle">
        {rows.slice(0, MAX_BUDGETS).map(({ key, name, reason, url }) => (
          <li key={key} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
            <Link
              href={url ?? ""}
              className="min-w-0 rounded-xs text-body-xs-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
            >
              {name}
            </Link>
            <span className="shrink-0 text-body-xs-regular text-secondary">
              {reason && t(`answers.reason.${reason}`)}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > MAX_BUDGETS && (
        <p className="text-body-xs-regular text-tertiary">
          {t("dashboards.more", { count: rows.length - MAX_BUDGETS })}
        </p>
      )}
    </div>
  );
}
