/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { ClockOutline, WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { readPlannedHours, writePlannedHours } from "@plane/utils";
// components
import { BudgetBar } from "@/components/budgets/budget-bar";
import { TextCell } from "@/components/budgets/lines/text-cell";
import type { TSaveResult } from "@/components/budgets/use-budget-changes";
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
import { showTimeError, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useWorkItemHours } from "@/hooks/use-planned-hours";
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { PlannedHoursService } from "@/services/planned-hours.service";

const plannedHoursService = new PlannedHoursService();

/** The server takes up to 10,000 hours */
const MAX_MINUTES = 600_000;

type Props = { workspaceSlug: string; projectId: string; issueId: string; disabled: boolean };

/** How long this work should take, next to how long it took. Sub-items count along. */
export const HoursProperty = observer(function HoursProperty(props: Props) {
  const { workspaceSlug, projectId, issueId, disabled } = props;
  // hooks
  const { data, mutate, canView } = useWorkItemHours(workspaceSlug, projectId, issueId);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();

  if (!canView || !data) return null;
  // derived values
  const { planned_minutes: own, planned_total: planned, worked_total: worked, is_over: isOver } = data;
  const inSubItems = planned - (own ?? 0);
  const shown = planned ? formatDuration(planned) : "";

  const handleSave = async (text: string): Promise<TSaveResult> => {
    try {
      const saved = await plannedHoursService.plan(workspaceSlug, projectId, issueId, readPlannedHours(text) || null);
      await mutate(saved, { revalidate: false });
      // The budget and the item above count these hours too
      void reloadTime();
      return "saved";
    } catch (error) {
      showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
      return "failed";
    }
  };

  const check = (text: string) => {
    if (!text) return undefined;
    const minutes = readPlannedHours(text);
    if (minutes === undefined) return t("planned_hours.invalid");
    return minutes > MAX_MINUTES ? t("planned_hours.too_many") : undefined;
  };

  // Nothing to say and nothing to change
  if (disabled && !planned) return null;

  return (
    <SidebarPropertyListItem icon={ClockOutline} label={t("planned_hours.title")}>
      <div className="-mt-1 flex min-w-0 grow flex-col gap-1">
        {disabled ? (
          <span className="flex h-10 items-center px-3 text-body-xs-regular text-primary tabular-nums">{shown}</span>
        ) : (
          <TextCell
            label={t("planned_hours.title")}
            shown={shown}
            typed={own ? writePlannedHours(own) : ""}
            placeholder={t("planned_hours.add")}
            check={check}
            onSave={handleSave}
          />
        )}
        {planned > 0 && (
          <div className="flex flex-col gap-1.5 px-3 pb-1">
            <BudgetBar
              used={worked}
              total={planned}
              label={t("planned_hours.label", { worked: formatDuration(worked), planned: formatDuration(planned) })}
            />
            <span className="text-caption-md-regular text-secondary tabular-nums">
              {t("planned_hours.worked", { worked: formatDuration(worked) })}
            </span>
            {isOver && (
              <span className="flex items-center gap-1 text-caption-md-regular text-danger-primary">
                <WarningTriangleOutline aria-hidden="true" className="size-3.5 shrink-0" />
                {t("planned_hours.over", { hours: formatDuration(worked - planned) })}
              </span>
            )}
            {inSubItems > 0 && (
              <span className="text-caption-md-regular text-tertiary">
                {t("planned_hours.split", { own: formatDuration(own ?? 0), rest: formatDuration(inSubItems) })}
              </span>
            )}
          </div>
        )}
      </div>
    </SidebarPropertyListItem>
  );
});
