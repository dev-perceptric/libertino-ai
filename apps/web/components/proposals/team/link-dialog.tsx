/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProposal } from "@plane/types";
// hooks
import { proposalService } from "@/hooks/use-proposals";
// local imports
import { useProposalProblem } from "../helper";

export type TLinkChange = "renew" | "off";

type Props = {
  workspaceSlug: string;
  proposalId: string;
  /** What someone wants to do. Nothing keeps it closed */
  change: TLinkChange | undefined;
  onChanged: (proposal: TProposal) => void;
  onClose: () => void;
};

/** Asks before a link that went out stops working. */
export function LinkDialog(props: Props) {
  const { workspaceSlug, proposalId, change, onChanged, onClose } = props;
  // states
  const [isBusy, setIsBusy] = useState(false);
  // The words stay while it closes
  const [shown, setShown] = useState<TLinkChange>("renew");
  // hooks
  const showProblem = useProposalProblem();
  const { t } = useTranslation();
  if (change && change !== shown) setShown(change);
  const submit = t(shown === "renew" ? "proposals.link.renew" : "proposals.link.off_submit");

  const handleSubmit = async (): Promise<void> => {
    setIsBusy(true);
    try {
      onChanged(
        await (shown === "renew"
          ? proposalService.renewLink(workspaceSlug, proposalId)
          : proposalService.switchLink(workspaceSlug, proposalId, false))
      );
      setToast({ type: "success", title: t(shown === "renew" ? "proposals.link.renewed" : "proposals.link.is_off") });
      onClose();
    } catch (problem) {
      showProblem(problem);
    }
    setIsBusy(false);
  };

  return (
    <ConfirmDialog
      isOpen={Boolean(change)}
      variant="primary"
      title={t(`proposals.link.${shown}_title`)}
      content={t(`proposals.link.${shown}_text`)}
      primaryButtonText={{ loading: submit, default: submit }}
      secondaryButtonText={t("client_portal.common.cancel")}
      isSubmitting={isBusy}
      handleClose={onClose}
      handleSubmit={handleSubmit}
    />
  );
}
