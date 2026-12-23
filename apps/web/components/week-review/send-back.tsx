/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ReplyOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
// components
import { getEntryName, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { ReasonDialog } from "./reason-dialog";

const timeWeeksService = new TimeWeeksService();

/** Whether the reader can send hours on this budget back: its owner, and admins. */
export const useCanSendBack = (workspaceSlug: string, ownerId: string | null): boolean => {
  const { data: currentUser } = useUser();
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  return isAdmin || (ownerId !== null && ownerId === currentUser?.id);
};

/** Sends hours on a budget back before anyone approved them, with what has to change. */
export function SendBack(props: { workspaceSlug: string; entry: TTimeEntry }) {
  const { workspaceSlug, entry } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const reloadTime = useReloadTime();
  // derived values
  const name = getEntryName(entry) || t("time_weeks.entry.no_note");

  return (
    <>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label={`${t("approvals.send_back")}: ${name}`}
        icon={<Icon icon={ReplyOutline} />}
        onClick={() => setIsOpen(true)}
      />
      <ReasonDialog
        isOpen={isOpen}
        title={t("time_weeks.budget.send_back_title", { hours: formatDuration(entry.minutes), name: entry.user_name })}
        description={name}
        label={t("time_weeks.review.note")}
        missing={t("time_weeks.review.note_missing")}
        action={t("approvals.send_back")}
        failedTitle={t("time_weeks.budget.not_sent_back")}
        onClose={() => setIsOpen(false)}
        onSave={async (note) => {
          await timeWeeksService.sendBack(workspaceSlug, [entry.id], note);
          setToast({ type: "success", title: t("time_weeks.budget.sent_back", { name: entry.user_name }) });
          void reloadTime();
        }}
      />
    </>
  );
}
