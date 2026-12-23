/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { PieOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
// hooks
import { useWorkItemLine } from "@/hooks/use-budgets";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { showTimeError } from "./helper";
import { useLineHint } from "./used-up";

const budgetService = new BudgetService();

const AUTOMATIC = "automatic";

/** The budget line a work item belongs to, so its time lands there. Nothing without a budget to pick from. */
export const WorkItemLine = observer(function WorkItemLine(props: {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled: boolean;
}) {
  const { workspaceSlug, projectId, issueId, disabled } = props;
  // hooks
  const { data, mutate } = useWorkItemLine(workspaceSlug, projectId, issueId);
  const { t } = useTranslation();
  const getLineHint = useLineHint();

  if (!data || (data.lines.length === 0 && !data.line)) return null;
  // derived values
  const { line, lines } = data;
  const own = line && !line.is_inherited ? line : null;
  const automatic = line?.is_inherited
    ? t("budgets.work_item.from_parent", { name: line.name })
    : t("budgets.work_item.automatic");

  const handleChange = async (value: string | null) => {
    try {
      const lineId = !value || value === AUTOMATIC ? null : value;
      await mutate(budgetService.setWorkItemLine(workspaceSlug, projectId, issueId, lineId), { revalidate: false });
    } catch (error) {
      showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
    }
  };

  return (
    <SidebarPropertyListItem icon={PieOutline} label={t("budgets.entry.line")}>
      {disabled ? (
        <span className="truncate text-body-xs-regular text-primary">{own?.name ?? automatic}</span>
      ) : (
        <SelectField
          variant="ghost"
          size="md"
          width="fit"
          aria-label={t("budgets.entry.line")}
          options={[
            { value: AUTOMATIC, label: automatic },
            ...lines.map((row) => ({
              value: row.id,
              label: row.name,
              description: [getBudgetLabel(row, lines), getLineHint(row)].filter(Boolean).join(" · "),
            })),
            // Its line doesn't take new time anymore
            ...(own && !lines.some(({ id }) => id === own.id)
              ? [{ value: own.id, label: own.name, description: own.budget_name }]
              : []),
          ]}
          value={own?.id ?? AUTOMATIC}
          onValueChange={(value) => void handleChange(value)}
        />
      )}
    </SidebarPropertyListItem>
  );
});
