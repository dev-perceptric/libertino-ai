/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { TimeTrackingOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { renderFormattedDate } from "@plane/utils";
// components
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
import { IssueDetailSidebarGroup } from "@/components/issues/issue-detail/sidebar-group";
import { HoursProperty } from "@/components/planned-hours/hours-property";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { useReloadTime, useWorkItemTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { ApprovalBadge } from "./approval-badge";
import { EntryActions } from "./entry-actions";
import { today, useDuration } from "./helper";
import { TimeFormDialog } from "./time-form-dialog";
import { WorkItemLine } from "./work-item-line";
import { TimerButton } from "./timer-button";

const timeTrackingService = new TimeTrackingService();

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled: boolean;
};

/** The time on a work item, with the buttons to add more. Guests don't see it. */
export const WorkItemTimeSection = observer(function WorkItemTimeSection(props: Props) {
  const { workspaceSlug, projectId, issueId, disabled } = props;
  // states
  const [isLogOpen, setIsLogOpen] = useState(false);
  // store hooks
  const { getProjectIdentifierById } = useProject();
  const {
    issue: { getIssueById },
  } = useIssueDetail();
  // hooks
  const { data } = useWorkItemTime(workspaceSlug, projectId, issueId);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();

  if (!data) return null;

  const { client_name: clientName, entries, minutes } = data;
  const issue = getIssueById(issueId);
  const workItem = issue ? `${getProjectIdentifierById(projectId)}-${issue.sequence_id} ${issue.name}` : undefined;

  return (
    <>
      <IssueDetailSidebarGroup label={t("time.title")}>
        <SidebarPropertyListItem icon={TimeTrackingOutline} label={t("time.tracked")}>
          <span className={minutes ? "text-body-xs-medium text-primary" : "text-body-xs-regular text-placeholder"}>
            {minutes ? formatDuration(minutes) : t("time.none")}
          </span>
        </SidebarPropertyListItem>
        <HoursProperty workspaceSlug={workspaceSlug} projectId={projectId} issueId={issueId} disabled={disabled} />
        <WorkItemLine workspaceSlug={workspaceSlug} projectId={projectId} issueId={issueId} disabled={disabled} />
        {!disabled && (
          <div className="flex flex-wrap gap-2">
            <TimerButton workspaceSlug={workspaceSlug} projectId={projectId} issueId={issueId} />
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("time.form.log")}
              onClick={() => setIsLogOpen(true)}
            />
          </div>
        )}
        {entries.length > 0 ? (
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {entries.map((entry) => (
              <li key={entry.id} className="flex items-start gap-2 py-2 pr-1.5 pl-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-body-xs-medium break-words text-primary">{entry.note || entry.user_name}</span>
                  <span className="text-caption-md-regular text-tertiary">
                    {[
                      entry.note && entry.user_name,
                      renderFormattedDate(entry.date),
                      clientName && !entry.billed_minutes && t("time.not_billed"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {(entry.approval === "waiting" || entry.approval === "sent_back") && (
                    <ApprovalBadge approval={entry.approval} />
                  )}
                </div>
                <span className="shrink-0 py-0.5 text-body-xs-medium text-secondary tabular-nums">
                  {formatDuration(entry.minutes)}
                </span>
                <EntryActions workspaceSlug={workspaceSlug} entry={entry} clientName={clientName} />
              </li>
            ))}
          </ul>
        ) : (
          !disabled && <p className="text-caption-md-regular text-tertiary">{t("time.empty")}</p>
        )}
      </IssueDetailSidebarGroup>
      <TimeFormDialog
        isOpen={isLogOpen}
        title={t("time.form.log")}
        workItem={workItem}
        clientName={clientName}
        initial={{ minutes: null, date: today(), note: "", is_billable: true }}
        place={{ workspaceSlug, projectId, issueId }}
        onClose={() => setIsLogOpen(false)}
        onSave={async (payload) => {
          await timeTrackingService.logTime(workspaceSlug, projectId, issueId, payload);
          void reloadTime();
        }}
      />
    </>
  );
});
