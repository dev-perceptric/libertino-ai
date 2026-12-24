/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TProposalOpen } from "@plane/types";

const isProposalOpen = (problem: unknown): problem is TProposalOpen =>
  typeof problem === "object" && problem !== null && "code" in problem && problem.code === "proposal_open";

type TQuestion = { client: string; number: string };

/**
 * Winning a deal by hand while the client hasn't answered yet. `ask` sends it, and when the proposal is still open it
 * asks before sending it again. It answers nothing when they'd rather go back. `dialog` has to be on the page.
 */
export const useOpenProposal = (): {
  ask: <TAnswer>(client: string, win: (closesProposal: boolean) => Promise<TAnswer>) => Promise<TAnswer | undefined>;
  dialog: ReactNode;
} => {
  // refs
  const answerRef = useRef<((goesOn: boolean) => void) | undefined>(undefined);
  // states
  const [question, setQuestion] = useState<TQuestion>({ client: "", number: "" });
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const confirm = t("proposals.win.open_confirm");

  const answer = (goesOn: boolean): void => {
    setIsOpen(false);
    answerRef.current?.(goesOn);
    answerRef.current = undefined;
  };

  return {
    ask: async (client, win) => {
      try {
        return await win(false);
      } catch (problem) {
        if (!isProposalOpen(problem)) throw problem;
        setQuestion({ client, number: problem.proposal.number });
        setIsOpen(true);
        const goesOn = await new Promise<boolean>((resolve) => {
          answerRef.current = resolve;
        });
        return goesOn ? win(true) : undefined;
      }
    },
    dialog: (
      <ConfirmDialog
        isOpen={isOpen}
        variant="warning"
        title={t("proposals.win.open_title")}
        content={t("proposals.win.open_text", question)}
        primaryButtonText={{ loading: confirm, default: confirm }}
        secondaryButtonText={t("proposals.win.go_back")}
        isSubmitting={false}
        handleClose={() => answer(false)}
        handleSubmit={() => answer(true)}
      />
    ),
  };
};
