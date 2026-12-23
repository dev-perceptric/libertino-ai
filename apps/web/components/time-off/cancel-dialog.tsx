/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequestDetail } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useTimeOffPreview } from "@/hooks/use-time-off";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { addDays, useAmount } from "./helper";
import { useReloadAll } from "./use-reload";

const timeOffService = new TimeOffService();

type Props = {
  workspaceSlug: string;
  request: TTimeOffRequestDetail;
  isOwn: boolean;
  isOpen: boolean;
  onClose: () => void;
};

/** Gives approved days back. Days until today stay, unless an admin takes those back too. */
export function CancelDialog(props: Props) {
  const { workspaceSlug, request, isOwn, isOpen, onClose } = props;
  // states
  const [takesAll, setTakesAll] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // derived values
  const now = today();
  const { id, kind, person, first_day, last_day, last_is_half } = request;
  const isOver = last_day !== null && last_day <= now;
  const isRunning = first_day <= now && !isOver;
  const tomorrow = addDays(now, 1);
  // hooks
  const { preview } = useTimeOffPreview(
    workspaceSlug,
    isOpen && isRunning && last_day
      ? {
          kind_id: kind.id,
          first_day: tomorrow,
          last_day,
          // One day has its half in the first field
          first_is_half: last_day === tomorrow && last_is_half,
          last_is_half: last_day !== tomorrow && last_is_half,
          ...(isOwn ? { request_id: id } : { person_id: person.id }),
        }
      : undefined
  );
  const reload = useReloadAll(workspaceSlug);
  const getAmount = useAmount();
  const { t } = useTranslation();

  const getContent = () => {
    if (isRunning && !takesAll) {
      if (!last_day) return t("time_off.cancel.ends_today");
      return preview?.amount
        ? t("time_off.cancel.running", { amount: getAmount(preview.amount, kind.unit) })
        : t("time_off.cancel.keeps_past");
    }
    return t("time_off.cancel.all", { amount: getAmount(request.amount, kind.unit) });
  };

  const handleCancel = async () => {
    setIsSaving(true);
    try {
      await timeOffService.cancel(workspaceSlug, id, isOver || takesAll);
      setToast({ type: "success", title: t("time_off.cancel.done") });
      await reload();
      onClose();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ConfirmDialog
      isOpen={isOpen}
      title={t("time_off.cancel.title")}
      content={getContent()}
      handleClose={onClose}
      handleSubmit={handleCancel}
      isSubmitting={isSaving}
      primaryButtonText={{ loading: t("time_off.cancel.action"), default: t("time_off.cancel.action") }}
      secondaryButtonText={t("time_off.cancel.keep")}
    >
      {isRunning && !isOwn && (
        <CheckboxField
          size="lg"
          label={t("time_off.cancel.past_too")}
          checked={takesAll}
          onCheckedChange={setTakesAll}
        />
      )}
    </ConfirmDialog>
  );
}
