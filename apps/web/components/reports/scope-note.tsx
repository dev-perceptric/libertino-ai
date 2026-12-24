/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReportResult } from "@plane/types";
// local imports
import { hasUnknown } from "./helper";

/** What someone has to know to read these numbers right: what's left out, and what counts twice. */
export function ScopeNote(props: {
  result: Pick<TReportResult, "scope" | "adds_up" | "groups" | "columns" | "rows" | "totals">;
}) {
  const { scope, adds_up, groups, columns } = props.result;
  const { t } = useTranslation();
  const isPartial = scope.seen < scope.all;

  const hidden = columns.filter(({ kind, is_hidden }) => is_hidden && kind === "money").length;

  const isUnknown = hasUnknown(props.result);

  if (!isPartial && adds_up && !hidden && !isUnknown) return null;
  return (
    <div className="flex flex-col gap-1 text-body-xs-regular text-tertiary">
      {hidden > 0 && <p>{t("reports.result.hidden_amounts", { count: hidden })}</p>}
      {isUnknown && <p>{t("reports.result.no_result")}</p>}
      {isPartial && <p>{t("reports.result.scope", scope)}</p>}
      {!adds_up && <p>{t(groups.includes("label") ? "reports.result.overlap_label" : "reports.result.overlap")}</p>}
    </div>
  );
}
