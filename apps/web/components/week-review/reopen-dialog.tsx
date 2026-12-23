/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { ReasonDialog } from "./reason-dialog";

const timeWeeksService = new TimeWeeksService();

type Props = {
  workspaceSlug: string;
  weekId: string;
  /** Only this one. Left out: the whole week. */
  entryId?: string;
  /** Whose week it is. */
  name: string;
  isOpen: boolean;
  onClose: () => void;
  onDone: () => Promise<unknown>;
};

/** Hours that were approved can change again. They need a yes after that. */
export function ReopenDialog(props: Props) {
  const { workspaceSlug, weekId, entryId, name, isOpen, onClose, onDone } = props;
  // hooks
  const { t } = useTranslation();

  const reopen = async (reason: string) => {
    if (entryId) {
      await timeWeeksService.reopenEntry(workspaceSlug, entryId, reason);
      setToast({ type: "success", title: t("time_weeks.reopen.entry_done", { name }) });
    } else {
      const { left } = await timeWeeksService.reopenWeek(workspaceSlug, weekId, reason);
      setToast({
        type: "success",
        title: t("time_weeks.reopen.week_done", { name }),
        message: left > 0 ? t("time_weeks.reopen.left", { count: left }) : undefined,
      });
    }
    await onDone();
  };

  return (
    <ReasonDialog
      isOpen={isOpen}
      title={t(entryId ? "time_weeks.reopen.entry_title" : "time_weeks.reopen.week_title")}
      description={t("time_weeks.reopen.description", { name })}
      label={t("time_weeks.reopen.why")}
      missing={t("time_weeks.review.note_missing")}
      action={t("time_weeks.reopen.action")}
      failedTitle={t("time_weeks.reopen.failed")}
      onClose={onClose}
      onSave={reopen}
    />
  );
}
