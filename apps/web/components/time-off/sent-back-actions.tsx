/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequest } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { RequestDialog } from "./request-dialog";
import { useReloadAll } from "./use-reload";

const timeOffService = new TimeOffService();

/** Why a request came back, with the ways to send it again or drop it. */
export function SentBackActions(props: { workspaceSlug: string; request: TTimeOffRequest }) {
  const { workspaceSlug, request } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const { t } = useTranslation();

  const handleWithdraw = async () => {
    setIsWithdrawing(true);
    try {
      await timeOffService.withdraw(workspaceSlug, request.id);
      setToast({ type: "success", title: t("time_off.panel.withdrawn") });
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsWithdrawing(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-3 px-4 pb-4 md:pl-15">
      {request.answer?.note && (
        <p className="text-body-xs-regular break-words whitespace-pre-line text-primary">
          {request.answer.by
            ? t("time_off.answer.note_by", { name: request.answer.by, note: request.answer.note })
            : request.answer.note}
        </p>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {request.can.change && (
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("time_off.mine.send_again")}
            onClick={() => setIsOpen(true)}
          />
        )}
        {request.can.withdraw && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time_off.panel.withdraw")}
            loading={isWithdrawing}
            onClick={() => void handleWithdraw()}
          />
        )}
      </div>
      <RequestDialog workspaceSlug={workspaceSlug} request={request} isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </div>
  );
}
