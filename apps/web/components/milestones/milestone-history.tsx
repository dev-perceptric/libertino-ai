/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Collapsible } from "@makeplane/propel/components/collapsible";
import { useTranslation } from "@plane/i18n";
import type { TActivityValue } from "@plane/types";
// components
import { SWATCHES } from "@/components/client-portal/team/accent-color-field";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";

const FIELDS = {
  name: "project_milestones.name",
  date: "project_milestones.date",
  color: "project_milestones.color",
  state: "project_milestones.state",
  client: "project_milestones.share_label",
  work_items: "project_milestones.work",
} as const;

const isKnown = (field: string): field is keyof typeof FIELDS => field in FIELDS;

/** Who changed what on a milestone. It loads once someone opens it. */
export function MilestoneHistory(props: { workspaceSlug: string; milestoneId: string }) {
  const { workspaceSlug, milestoneId } = props;
  // hooks
  const { t } = useTranslation();

  const formatValue = (field: string, value: TActivityValue) => {
    if (field === "state") return t(value === "done" ? "project_milestones.done" : "project_milestones.planned");
    if (field === "client" && !value) return t("project_milestones.team_only");
    const swatch = field === "color" && SWATCHES.find((option) => option.value === value);
    return swatch ? t(`client_portal.settings.colors.${swatch.key}`) : undefined;
  };

  return (
    <Collapsible trigger={t("record_activity.title")}>
      <RecordActivityList
        workspaceSlug={workspaceSlug}
        recordType="milestone"
        recordId={milestoneId}
        fieldLabel={(field) => (isKnown(field) ? t(FIELDS[field]) : field)}
        formatValue={formatValue}
      />
    </Collapsible>
  );
}
