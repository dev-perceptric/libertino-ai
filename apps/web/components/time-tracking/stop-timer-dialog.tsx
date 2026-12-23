/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// hooks
import { getTimerSeconds, useReloadTime, useTimer } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { dayOf, today, toMinutes } from "./helper";
import { TimeFormDialog } from "./time-form-dialog";

const timeTrackingService = new TimeTrackingService();

type TRunningTimer = NonNullable<ReturnType<typeof useTimer>["timer"]>;

/** Asks what to save. The timer keeps going until the time is saved or thrown away. */
export function StopTimerDialog(props: {
  workspaceSlug: string;
  timer: TRunningTimer | null;
  isOpen: boolean;
  onClose: () => void;
}) {
  const { workspaceSlug, timer: currentTimer, isOpen, onClose } = props;
  // hooks
  const { setTimer } = useTimer(workspaceSlug);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  // The dialog still shows this timer while it closes
  const lastTimer = useRef(currentTimer);
  if (currentTimer) lastTimer.current = currentTimer;
  const timer = lastTimer.current;

  if (!timer) return null;

  const startedOn = dayOf(timer.started_at);

  return (
    <TimeFormDialog
      isOpen={isOpen && Boolean(currentTimer)}
      title={t("time.timer.save_question")}
      workItem={`${timer.key} ${timer.name}`}
      clientName={timer.client_name}
      initial={{ minutes: toMinutes(getTimerSeconds(timer)), date: startedOn, note: "", is_billable: true }}
      place={{ workspaceSlug, projectId: timer.project_id, issueId: timer.issue_id }}
      hideDay={startedOn === today()}
      cancelLabel={t("time.timer.keep_going")}
      onClose={onClose}
      onThrowAway={async () => {
        await timeTrackingService.throwTimerAway(workspaceSlug);
        await setTimer(null);
      }}
      onSave={async (data) => {
        await timeTrackingService.saveTimer(workspaceSlug, data);
        await setTimer(null);
        void reloadTime();
      }}
    />
  );
}
