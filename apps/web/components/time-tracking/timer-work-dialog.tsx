/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TTimer } from "@plane/types";
// hooks
import { useTimer } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { showTimeError } from "./helper";
import type { TTimeWork } from "./project-and-item";
import { ProjectAndItem } from "./project-and-item";

const timeTrackingService = new TimeTrackingService();

const LONGEST_NOTE = 500;

type Props = { workspaceSlug: string; timer: TTimer; onClose: () => void };

function TimerWorkForm(props: Props) {
  const { workspaceSlug, timer, onClose } = props;
  // states
  const [note, setNote] = useState(timer.note);
  const [work, setWork] = useState<TTimeWork>({
    projectId: timer.project_id,
    item: timer.issue_id ? { id: timer.issue_id, label: `${timer.key} ${timer.name}` } : null,
  });
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { setTimer } = useTimer(workspaceSlug);
  const { t } = useTranslation();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      await setTimer(
        await timeTrackingService.updateTimer(workspaceSlug, {
          note: note.trim(),
          project_id: work.projectId,
          issue_id: work.item?.id ?? null,
        })
      );
      onClose();
    } catch (error) {
      showTimeError(t("time.timer.failed"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("time_weeks.timer.what")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="note"
              autoComplete="off"
              label={t("time_weeks.timer.note")}
              placeholder={t("time.form.note_placeholder")}
              maxLength={LONGEST_NOTE}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <ProjectAndItem workspaceSlug={workspaceSlug} value={work} onChange={setWork} isProjectRequired={false} />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time_weeks.common.save")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
}

/** What a running timer is for. It keeps going, and all of this can still change when it stops. */
export function TimerWorkDialog(props: Omit<Props, "timer"> & { timer: TTimer | null; isOpen: boolean }) {
  const { timer, isOpen, ...formProps } = props;

  return (
    <Dialog open={isOpen && Boolean(timer)} onOpenChange={(open) => !open && formProps.onClose()}>
      <DialogContent size="xs">{timer && <TimerWorkForm {...formProps} timer={timer} />}</DialogContent>
    </Dialog>
  );
}
