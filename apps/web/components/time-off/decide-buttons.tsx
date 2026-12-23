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
import type { TApprovalDecision, TTimeOffRequestDetail } from "@plane/types";
// components
import { SendBackDialog } from "@/components/approvals/send-back-dialog";
import { showErrorToast } from "@/components/client-portal/team/helper";
// services
import { ApprovalsService } from "@/services/approvals.service";
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useReloadAll } from "./use-reload";

const approvalsService = new ApprovalsService();
const timeOffService = new TimeOffService();

/** Yes, or back with a note. The same two answers as in the inbox. */
export function DecideButtons(props: { workspaceSlug: string; request: TTimeOffRequestDetail }) {
  const { workspaceSlug, request } = props;
  // states
  const [busy, setBusy] = useState<TApprovalDecision | undefined>();
  const [isSendingBack, setIsSendingBack] = useState(false);
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const { t } = useTranslation();

  /** The person may have changed the days while this was open. Then there's a new question to answer. */
  const isAskedAnew = async () => {
    try {
      const { state, approval_id } = await timeOffService.getRequest(workspaceSlug, request.id);
      return state === "waiting" && approval_id !== request.approval_id;
    } catch {
      // It's gone or no longer theirs to answer. The error of the answer says more
      return false;
    }
  };

  const decide = async (state: TApprovalDecision, note?: string) => {
    if (!request.approval_id) return;
    setBusy(state);
    try {
      await approvalsService.decide(workspaceSlug, [request.approval_id], state, note);
      setToast({
        type: "success",
        title: t(state === "approved" ? "approvals.approved" : "approvals.sent_back", { count: 1 }),
      });
    } catch (error) {
      if (await isAskedAnew())
        setToast({ type: "warning", title: t("time_off.panel.changed", { name: request.person.name }) });
      else showErrorToast(t("approvals.not_saved"), error, t("client_portal.common.try_again"));
    }
    setIsSendingBack(false);
    await reload();
    setBusy(undefined);
  };

  return (
    <div className="grid grid-cols-2 gap-2">
      <Button
        variant="secondary"
        size="lg"
        stretch="full"
        label={t("approvals.send_back")}
        loading={busy === "sent_back"}
        disabled={Boolean(busy)}
        onClick={() => setIsSendingBack(true)}
      />
      <Button
        variant="primary"
        size="lg"
        stretch="full"
        label={t("approvals.approve")}
        loading={busy === "approved"}
        disabled={Boolean(busy)}
        onClick={() => void decide("approved")}
      />
      <SendBackDialog
        isOpen={isSendingBack}
        count={1}
        onClose={() => setIsSendingBack(false)}
        onSend={(note) => decide("sent_back", note)}
      />
    </div>
  );
}
