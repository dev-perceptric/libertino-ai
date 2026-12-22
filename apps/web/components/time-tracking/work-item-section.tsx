/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { PlayOutline, StopOutline, TimeTrackingOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import { renderFormattedDate } from "@plane/utils";
// components
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
import { IssueDetailSidebarGroup } from "@/components/issues/issue-detail/sidebar-group";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { getTimerSeconds, useReloadTime, useTimer, useWorkItemTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { EntryActions } from "./entry-actions";
import { showTimeError, today, toMinutes, useDuration } from "./helper";
import { StopTimerDialog } from "./stop-timer-dialog";
import { TimeFormDialog } from "./time-form-dialog";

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
  const [open, setOpen] = useState<"log" | "stop" | "switch" | undefined>();
  const [isStarting, setIsStarting] = useState(false);
  // store hooks
  const { getProjectIdentifierById } = useProject();
  const {
    issue: { getIssueById },
  } = useIssueDetail();
  // hooks
  const { data } = useWorkItemTime(workspaceSlug, projectId, issueId);
  const { timer, setTimer, reloadTimer } = useTimer(workspaceSlug);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();

  if (!data) return null;

  const { client_name: clientName, entries, minutes } = data;
  const issue = getIssueById(issueId);
  const workItem = issue ? `${getProjectIdentifierById(projectId)}-${issue.sequence_id} ${issue.name}` : undefined;
  const isTimerHere = timer?.issue_id === issueId;
  const close = () => setOpen(undefined);

  const start = async (saveCurrent = false) => {
    setIsStarting(true);
    try {
      await setTimer(
        await timeTrackingService.startTimer(workspaceSlug, {
          project_id: projectId,
          issue_id: issueId,
          save_current: saveCurrent,
          date: today(),
        })
      );
      if (saveCurrent) void reloadTime();
    } catch (error) {
      showTimeError(t("time.timer.failed"), error, t("client_portal.common.try_again"));
      // Another tab may have started one
      void reloadTimer();
    } finally {
      setIsStarting(false);
      close();
    }
  };

  return (
    <>
      <IssueDetailSidebarGroup label={t("time.title")}>
        <SidebarPropertyListItem icon={TimeTrackingOutline} label={t("time.tracked")}>
          <span className={minutes ? "text-body-xs-medium text-primary" : "text-body-xs-regular text-placeholder"}>
            {minutes ? formatDuration(minutes) : t("time.none")}
          </span>
        </SidebarPropertyListItem>
        {!disabled && (
          <div className="flex flex-wrap gap-2">
            {isTimerHere ? (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                icon={<Icon icon={StopOutline} />}
                label={t("time.timer.stop")}
                onClick={() => setOpen("stop")}
              />
            ) : (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                icon={<Icon icon={PlayOutline} />}
                label={t("time.timer.start")}
                loading={isStarting && !timer}
                onClick={() => (timer ? setOpen("switch") : void start())}
              />
            )}
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("time.form.log")}
              onClick={() => setOpen("log")}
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
                      clientName && !entry.is_billable && t("time.not_billed"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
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
        isOpen={open === "log"}
        title={t("time.form.log")}
        workItem={workItem}
        clientName={clientName}
        initial={{ minutes: 0, date: today(), note: "", is_billable: true }}
        onClose={close}
        onSave={async (payload) => {
          await timeTrackingService.logTime(workspaceSlug, projectId, issueId, payload);
          void reloadTime();
        }}
      />
      <StopTimerDialog
        workspaceSlug={workspaceSlug}
        timer={isTimerHere ? timer : null}
        isOpen={open === "stop"}
        onClose={close}
      />
      <ConfirmDialog
        isOpen={open === "switch"}
        variant="primary"
        title={t("time.timer.switch")}
        content={t("time.timer.switch_description", {
          duration: formatDuration(timer ? toMinutes(getTimerSeconds(timer)) : 0),
          current: timer ? `${timer.key} ${timer.name}` : "",
        })}
        primaryButtonText={{ loading: t("time.timer.switch_action"), default: t("time.timer.switch_action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isStarting}
        handleClose={close}
        handleSubmit={() => start(true)}
      />
    </>
  );
});
