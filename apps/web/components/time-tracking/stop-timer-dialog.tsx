/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// hooks
import { getTimerSeconds, useReloadTime, useTimer } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { dayOf, getTimerName, today, toMinutes } from "./helper";
import type { TTimeWork } from "./project-and-item";
import { ProjectAndItem } from "./project-and-item";
import { getForgottenTimer } from "./stopped-at-field";
import { TimeFormDialog } from "./time-form-dialog";

const timeTrackingService = new TimeTrackingService();

type TRunningTimer = NonNullable<ReturnType<typeof useTimer>["timer"]>;

/** Asks what to save. The timer keeps going until the time is saved, kept for later or thrown away. */
export function StopTimerDialog(props: {
  workspaceSlug: string;
  timer: TRunningTimer | null;
  isOpen: boolean;
  onClose: () => void;
  /** See `TimeFormDialog`. */
  onClosed?: () => void;
}) {
  const { workspaceSlug, timer: currentTimer, isOpen, onClose, onClosed } = props;
  // states
  const [picked, setPicked] = useState<TTimeWork | undefined>();
  const [error, setError] = useState<string | undefined>();
  // hooks
  const { setTimer } = useTimer(workspaceSlug);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  // The dialog still shows this timer while it closes
  const lastTimer = useRef(currentTimer);
  if (currentTimer) lastTimer.current = currentTimer;
  const timer = lastTimer.current;

  if (!timer) return null;
  // derived values
  const startedOn = dayOf(timer.started_at);
  const seconds = getTimerSeconds(timer);
  const work = picked ?? { projectId: timer.project_id, item: null };
  const projectId = timer.issue_id ? timer.project_id : work.projectId;
  const issueId = timer.issue_id ?? work.item?.id ?? null;

  const close = () => {
    onClose();
    setPicked(undefined);
    setError(undefined);
  };

  return (
    <TimeFormDialog
      isOpen={isOpen && Boolean(currentTimer)}
      onClosed={onClosed}
      title={t("time.timer.save_question")}
      workItem={timer.issue_id ? getTimerName(timer) : undefined}
      clientName={timer.issue_id ? timer.client_name : undefined}
      initial={{ minutes: toMinutes(seconds), date: startedOn, note: timer.note, is_billable: true }}
      place={projectId ? { workspaceSlug, projectId, issueId } : undefined}
      forgotten={getForgottenTimer(timer, seconds)}
      hideDay={startedOn === today()}
      cancelLabel={t("time.timer.keep_going")}
      failedTitle={t(timer.is_running ? "time_weeks.timer.still_running" : "time_weeks.timer.still_there")}
      onClose={close}
      onThrowAway={async () => {
        await timeTrackingService.throwTimerAway(workspaceSlug);
        await setTimer(null);
      }}
      onFinishLater={
        projectId
          ? undefined
          : async (data) => {
              await timeTrackingService.saveTimer(workspaceSlug, { ...data, later: true });
              await setTimer(null);
              void reloadTime();
            }
      }
      onCheck={() => {
        if (!projectId) setError(t("time_weeks.work.project_required"));
        return Boolean(projectId);
      }}
      onSave={async (data) => {
        if (!projectId) return;
        await timeTrackingService.saveTimer(workspaceSlug, {
          ...data,
          ...(!timer.issue_id && { project_id: projectId, issue_id: issueId }),
        });
        await setTimer(null);
        void reloadTime();
      }}
    >
      {!timer.issue_id && (
        <ProjectAndItem
          workspaceSlug={workspaceSlug}
          value={work}
          onChange={(next) => {
            setPicked(next);
            setError(undefined);
          }}
          error={error}
        />
      )}
    </TimeFormDialog>
  );
}
