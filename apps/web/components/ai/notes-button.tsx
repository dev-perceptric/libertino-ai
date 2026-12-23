/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { StickyNoteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TAISuggestions } from "@plane/types";
// hooks
import { useAI } from "@/hooks/use-ai";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { NotesDialog } from "./notes-dialog";
import { useQuestion } from "./use-question";

const aiService = new AIService();

type Props = {
  workspaceSlug: string;
  projectId: string;
  /** Reads this client request, in place of notes someone pastes. */
  request?: { issueId: string; clientId: string };
  onAdded: () => void;
};

/** "From notes" next to a project's work items, and "Suggest work items" on a client's request. */
export const NotesButton = observer(function NotesButton(props: Props) {
  const { workspaceSlug, projectId, request, onAdded } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { can } = useAI(workspaceSlug);
  const { question, ask, forget } = useQuestion<TAISuggestions>();

  if (!can("work_items", { projectId, clientId: request?.clientId })) return null;

  const askFor = (notes: string) =>
    void ask(() =>
      aiService.suggestWorkItems(workspaceSlug, {
        project_id: projectId,
        ...(request ? { request_issue_id: request.issueId } : { notes }),
      })
    );

  return (
    <>
      {request ? (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("ai_assistant.notes.suggest")}
          onClick={() => {
            setIsOpen(true);
            askFor("");
          }}
        />
      ) : (
        <IconButton
          variant="secondary"
          size="md"
          aria-label={t("ai_assistant.notes.button")}
          icon={<Icon icon={StickyNoteOutline} />}
          onClick={() => setIsOpen(true)}
        />
      )}
      <NotesDialog
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isRequest={!!request}
        isOpen={isOpen}
        question={question}
        onAsk={askFor}
        onAdded={onAdded}
        onClose={() => {
          setIsOpen(false);
          forget();
        }}
      />
    </>
  );
});
