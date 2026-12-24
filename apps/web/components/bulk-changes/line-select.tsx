/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { uniqBy } from "lodash-es";
import useSWR from "swr";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
// services
import { BudgetService } from "@/services/budget.service";

const budgetService = new BudgetService();

/** Work items of one project can be for different clients, so a few of them are asked for their lines. */
const ASKED = 5;

const NO_LINE = "none";

/** The budget lines some work items of a project can go on. */
export const useSharedLines = (workspaceSlug: string, projectId: string | undefined, issueIds: string[]) => {
  const asked = issueIds.slice(0, ASKED);
  const { data } = useSWR(projectId ? `TIME_TRACKING_SHARED_LINES_${asked.join("_")}` : null, async () => {
    const answers = await Promise.all(
      asked.map((issueId) => budgetService.workItemLine(workspaceSlug, projectId ?? "", issueId))
    );
    return uniqBy(
      answers.flatMap(({ lines }) => lines),
      "id"
    );
  });
  return data ?? [];
};

export function LineSelect(props: {
  lines: ReturnType<typeof useSharedLines>;
  /** A line, null for none, or undefined to leave it as it is */
  value: string | null | undefined;
  onChange: (lineId: string | null) => void;
}) {
  const { lines, value, onChange } = props;
  const { t } = useTranslation();
  return (
    <SelectField
      size="md"
      aria-label={t("planned_hours.line")}
      options={[
        ...lines.map((line) => ({ value: line.id, label: line.name, description: getBudgetLabel(line, lines) })),
        { value: NO_LINE, label: t("bulk_changes.change.no_line") },
      ]}
      value={value === null ? NO_LINE : (value ?? null)}
      placeholder={t("bulk_changes.change.no_change")}
      onValueChange={(picked) => picked && onChange(picked === NO_LINE ? null : picked)}
    />
  );
}
