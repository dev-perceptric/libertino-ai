/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TProposal } from "@plane/types";
import { copyTextToClipboard } from "@plane/utils";
// components
import { htmlToText } from "@/components/ai/text";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
// local imports
import { useProposalProblem } from "../helper";
import { findTitle } from "./editable-page";
import type { TProposalDraft } from "./use-proposal-draft";

/** Everything someone wrote, as plain text to paste somewhere. */
const getOwnText = ({ title, parts }: TProposal, getHeading: (id: string) => string): string =>
  [title, ...parts.flatMap((part) => (part.html ? [part.title || getHeading(part.id), htmlToText(part.html)] : []))]
    .filter(Boolean)
    .join("\n\n");

/** Whether everything is saved. It says so to a screen reader as well. */
export function SaveState({ state }: Pick<TProposalDraft, "state">) {
  // hooks
  const { t } = useTranslation();
  const isShown = state.status === "saving" || state.status === "saved";
  return (
    <span role="status" className="text-body-xs-regular whitespace-nowrap text-tertiary">
      {isShown && t(`proposals.editor.${state.status}`)}
    </span>
  );
}

const BOX = "sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3";

/** Why something isn't saved, and what to do now. It stays in view, because typing goes on further down. */
export function SaveProblem({ draft }: { draft: TProposalDraft }) {
  const { proposal, state, flush, loadTheirs } = draft;
  // states
  const [isLoading, setIsLoading] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  // hooks
  const { t } = useTranslation();
  const showProblem = useProposalProblem();

  if (state.status === "failed")
    return (
      <div role="alert" className={`${BOX} border-danger-strong bg-danger-subtle`}>
        <p className="min-w-0 flex-1 text-body-sm-regular text-primary">
          {t("proposals.editor.not_saved")} {state.message}
        </p>
        <Button
          variant="secondary"
          size="sm"
          stretch="auto"
          label={t("client_portal.common.retry")}
          onClick={() => {
            void flush();
            keepFocus(findTitle);
          }}
        />
      </div>
    );
  if (state.status !== "conflict") return null;

  const handleLoad = async (): Promise<void> => {
    setIsLoading(true);
    try {
      await loadTheirs();
      keepFocus(findTitle);
    } catch (problem) {
      showProblem(problem);
    }
    setIsLoading(false);
  };

  const handleCopy = async (): Promise<void> => {
    try {
      await copyTextToClipboard(getOwnText(proposal, (id) => t(`proposals.parts.${id}`)));
      setIsCopied(true);
    } catch (problem) {
      showProblem(problem);
    }
  };

  return (
    <div role="alert" className={`${BOX} border-warning-strong bg-warning-subtle`}>
      <p className="min-w-0 flex-1 text-body-sm-regular text-primary">{state.message}</p>
      <span className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          stretch="auto"
          label={t(isCopied ? "proposals.editor.copied" : "proposals.editor.copy_mine")}
          onClick={() => void handleCopy()}
        />
        <Button
          variant="primary"
          size="sm"
          stretch="auto"
          label={t("proposals.editor.load_theirs")}
          loading={isLoading}
          onClick={() => void handleLoad()}
        />
      </span>
    </div>
  );
}
