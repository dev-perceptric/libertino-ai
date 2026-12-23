/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import {
  BuildingOutline,
  DueDateOutline,
  LeadOutline,
  MembersOutline,
  StartDateOutline,
} from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TProjectOverview } from "@plane/types";
// components
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { parseDay, showTimeError, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions, useUserProfile } from "@/hooks/store/user";
import { useModules } from "@/hooks/use-modules";
// local imports
import { useDates } from "./helper";

type Props = {
  workspaceSlug: string;
  projectId: string;
  clients: TProjectOverview["clients"];
};

/** Who works on the project, for whom, and when. Admins set the dates right here. */
export const ProjectDetails = observer(function ProjectDetails(props: Props) {
  const { workspaceSlug, projectId, clients } = props;
  // store hooks
  const { getProjectById, updateProject } = useProject();
  const {
    getUserDetails,
    project: { getProjectMemberIds },
  } = useMember();
  const { allowPermissions } = useUserPermissions();
  const { data: userProfile } = useUserProfile();
  // hooks
  const { isOn } = useModules(workspaceSlug);
  const { t } = useTranslation();
  const { formatDate } = useDates();
  // derived values
  const project = getProjectById(projectId);
  const lead = project?.project_lead;
  const leadId = typeof lead === "string" ? lead : lead?.id;
  const memberIds = getProjectMemberIds(projectId, false) ?? [];
  const canEdit =
    !project?.archived_at &&
    allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  const none = <span className="text-body-xs-regular text-placeholder">{t("project_overview.details.none")}</span>;

  const saveDate = async (field: "start_date" | "target_date", day: Date | null) => {
    try {
      await updateProject(workspaceSlug, projectId, { [field]: day ? toPayloadDate(day) : null });
    } catch (error) {
      showTimeError(t("project_overview.details.not_saved"), error, t("client_portal.common.try_again"));
    }
  };

  const renderDate = (field: "start_date" | "target_date") => {
    const day = project?.[field];
    if (!canEdit) return day ? <span className="text-body-xs-regular text-primary">{formatDate(day)}</span> : none;
    return (
      <DateSelect
        variant="select-ghost-md"
        className="-ml-2"
        value={day ? parseDay(day) : null}
        onChange={(value) => void saveDate(field, value)}
        minDate={field === "target_date" && project?.start_date ? parseDay(project.start_date) : undefined}
        maxDate={field === "start_date" && project?.target_date ? parseDay(project.target_date) : undefined}
        weekStartsOn={userProfile?.start_of_the_week}
        placeholder={t("project_overview.details.add_date")}
        clearable
        clearLabel={t("project_overview.details.clear_date")}
      />
    );
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-sm-semibold text-primary">{t("project_overview.details.title")}</h2>
      <div className="flex flex-col">
        {isOn("clients") && (
          <SidebarPropertyListItem icon={BuildingOutline} label={t("project_overview.details.client")}>
            {clients.length > 0
              ? clients.map((client) => (
                  <Link
                    key={client.id}
                    href={`/${workspaceSlug}/clients/${client.id}/`}
                    className="w-full truncate text-body-xs-regular text-primary hover:underline"
                  >
                    {client.name}
                  </Link>
                ))
              : none}
          </SidebarPropertyListItem>
        )}
        <SidebarPropertyListItem icon={LeadOutline} label={t("project_overview.details.lead")}>
          {leadId ? (
            <span className="flex min-w-0 items-center gap-1.5 text-body-xs-regular text-primary">
              <ButtonAvatars userIds={leadId} showTooltip />
              <span className="truncate">{getUserDetails(leadId)?.display_name}</span>
            </span>
          ) : (
            none
          )}
        </SidebarPropertyListItem>
        <SidebarPropertyListItem icon={MembersOutline} label={t("project_overview.details.team")}>
          {memberIds.length > 0 ? <ButtonAvatars userIds={memberIds} max={5} showTooltip={false} /> : none}
        </SidebarPropertyListItem>
        <SidebarPropertyListItem icon={StartDateOutline} label={t("project_overview.details.start")}>
          {renderDate("start_date")}
        </SidebarPropertyListItem>
        <SidebarPropertyListItem icon={DueDateOutline} label={t("project_overview.deadline.label")}>
          {renderDate("target_date")}
        </SidebarPropertyListItem>
      </div>
    </section>
  );
});
