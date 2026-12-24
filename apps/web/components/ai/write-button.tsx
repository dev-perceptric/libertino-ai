/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSubmenu,
  MenuSubmenuContent,
  MenuSubmenuTrigger,
  MenuTrigger,
} from "@makeplane/propel/components/menu";
import { AiStar1Outline } from "@makeplane/propel/icons";
import { SUPPORTED_LANGUAGES, useTranslation } from "@plane/i18n";
import type { TAIWriteAction, TAIWriteAnswer, TAIWritePlace } from "@plane/types";
// hooks
import { useAI } from "@/hooks/use-ai";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { hasWords } from "./text";
import { useQuestion } from "./use-question";
import { WriteDialog } from "./write-dialog";

const aiService = new AIService();

const REWRITES = ["shorter", "clearer", "friendlier", "fix"] as const;

type TRequest = { action: TAIWriteAction; html: string; language?: string };

export type TWriteButtonProps = {
  workspaceSlug: string;
  projectId?: string;
  place: TAIWritePlace;
  workItemId?: string;
  /** In place of a project. Nothing is marked as taken there */
  proposal?: { id: string; clientId: string };
  /** Adds "Answer {client}". Only for a comment this client is going to read. */
  clientName?: string;
  /** With its name next to the icon, or the icon alone. */
  look?: "text" | "icon";
  /** The text to work on. For a page that's the selection, and empty without one. */
  getHtml: () => string;
  /** The person wants the new text. `actionId` goes to `markAsTaken` once it's saved. */
  onTake: (html: string, actionId: string) => void;
};

/** Whether the menu or the dialog of a write button is open, for places that close on Escape themselves. */
export const isWriteHelpOpen = (): boolean => !!document.querySelector("[data-ai-help]");

/** "Help with writing": a menu, and a dialog that shows the old and the new text before anything changes. */
export const WriteButton = observer(function WriteButton(props: TWriteButtonProps) {
  const { workspaceSlug, projectId, place, workItemId, proposal, clientName, look = "icon" } = props;
  const { getHtml, onTake } = props;
  // refs
  const triggerRef = useRef<HTMLButtonElement>(null);
  // states
  const [html, setHtml] = useState("");
  const [request, setRequest] = useState<TRequest>();
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { can } = useAI(workspaceSlug);
  const { question, ask, forget } = useQuestion<TAIWriteAnswer>();
  // derived values
  const isEmpty = !hasWords(html);
  const name = t("ai_assistant.write.button");
  const icon = <Icon icon={AiStar1Outline} />;

  if (!can("writing", { projectId, clientId: proposal?.clientId })) return null;

  const send = (next: TRequest) => {
    setRequest(next);
    setIsOpen(true);
    void ask(() =>
      aiService.write(workspaceSlug, {
        ...next,
        place,
        project_id: projectId,
        work_item_id: workItemId,
        proposal_id: proposal?.id,
      })
    );
  };

  const pick = (action: TAIWriteAction, language?: string) => send({ action, html, language });

  return (
    <>
      <Menu
        onOpenChange={(open) => {
          if (open) setHtml(getHtml());
        }}
      >
        <MenuTrigger
          render={
            look === "text" ? (
              <Button ref={triggerRef} variant="ghost" size="sm" stretch="auto" label={name} icon={icon} />
            ) : (
              <IconButton ref={triggerRef} variant="ghost" size="sm" aria-label={name} icon={icon} />
            )
          }
        />
        <MenuContent data-ai-help>
          {clientName && (
            <>
              <MenuItem
                label={t("ai_assistant.write.answer_the_client")}
                description={clientName}
                onClick={() => pick("answer_client")}
              />
              <MenuSeparator />
            </>
          )}
          <MenuGroup>
            {isEmpty && (
              <MenuLabel>
                {t(`ai_assistant.write.${place === "page" ? "nothing_selected" : "nothing_written"}`)}
              </MenuLabel>
            )}
            {REWRITES.map((action) => (
              <MenuItem
                key={action}
                label={t(`ai_assistant.write.${action}`)}
                disabled={isEmpty}
                onClick={() => pick(action)}
              />
            ))}
            <MenuSubmenu>
              <MenuSubmenuTrigger label={t("ai_assistant.write.translate")} disabled={isEmpty} />
              <MenuSubmenuContent data-ai-help>
                {SUPPORTED_LANGUAGES.map(({ value, label }) => (
                  <MenuItem key={value} label={label} onClick={() => pick("translate", value)} />
                ))}
              </MenuSubmenuContent>
            </MenuSubmenu>
          </MenuGroup>
        </MenuContent>
      </Menu>
      {request && (
        <WriteDialog
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          place={place}
          title={t(`ai_assistant.write.${request.action}`, { client: clientName ?? "" })}
          before={request.html}
          isAnswer={request.action === "answer_client"}
          isOpen={isOpen}
          question={question}
          onRetry={() => send(request)}
          onClose={() => {
            setIsOpen(false);
            forget();
            // The menu item that opened the dialog is gone, so the focus has to be sent back
            setTimeout(() => triggerRef.current?.focus());
          }}
          onTake={onTake}
        />
      )}
    </>
  );
});
