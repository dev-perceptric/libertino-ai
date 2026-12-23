/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAISuggestions } from "@plane/types";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { AIErrorNote, useAIErrorText } from "./ai-error";
import { toAIError } from "./helper";
import { SuggestionCard } from "./suggestion-card";
import type { TSuggestionDraft } from "./suggestion-card";
import type { TQuestion } from "./use-question";
import { AIWaiting } from "./waiting";

const aiService = new AIService();

const MAX_NOTES = 30_000;

const toDrafts = ({ id, items }: TAISuggestions): TSuggestionDraft[] =>
  items.map((suggestion, index) => ({
    key: `${id}-${index}`,
    suggestion,
    // Something like it exists already, so adding it takes a decision
    isKept: !suggestion.same_as,
    name: suggestion.name,
    text: suggestion.text,
    assigneeId: suggestion.assignee?.id ?? null,
    targetDate: suggestion.target_date,
  }));

type TCardsProps = {
  workspaceSlug: string;
  projectId: string;
  title: string;
  answer: TAISuggestions;
  onAdded: () => void;
  onLeave: () => void;
};

function NotesHeading({ title }: { title: string }) {
  return (
    <DialogHeader>
      <DialogHeading>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeading>
    </DialogHeader>
  );
}

/** Every suggestion, open for changes. Nothing exists until someone adds them. */
function SuggestionCards(props: TCardsProps) {
  const { workspaceSlug, projectId, title, answer, onAdded, onLeave } = props;
  // refs
  const introRef = useRef<HTMLParagraphElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // states
  const [drafts, setDrafts] = useState(() => toDrafts(answer));
  const [client, setClient] = useState(answer.client);
  const [showsClient, setShowsClient] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string>();
  // hooks
  const { t } = useTranslation();
  const textOf = useAIErrorText();
  // derived values
  const kept = drafts.filter((draft) => draft.isKept);

  useEffect(() => introRef.current?.focus(), []);

  const change = (key: string, changes: Partial<TSuggestionDraft>) =>
    setDrafts((all) => all.map((draft) => (draft.key === key ? { ...draft, ...changes } : draft)));

  /** Marks the cards that need work and goes to the first one, which can be far up a long list */
  const pointAt = (cards: TSuggestionDraft[], message: string) => {
    cards.forEach(({ key }) => change(key, { error: message }));
    const position = drafts.findIndex(({ key }) => key === cards[0]?.key);
    listRef.current?.children[position]?.querySelector<HTMLInputElement>("input[name=title]")?.focus();
  };

  const handleAdd = async () => {
    const nameless = kept.filter((draft) => !draft.name.trim());
    if (nameless.length) {
      pointAt(nameless, t("ai_assistant.notes.name_missing"));
      return;
    }
    setError(undefined);
    setIsAdding(true);
    try {
      const { added } = await aiService.addWorkItems(workspaceSlug, {
        id: answer.id,
        show_client: showsClient,
        items: kept.map(({ name, text, assigneeId, targetDate }) => ({
          name: name.trim(),
          text: text.trim(),
          assignee_id: assigneeId,
          target_date: targetDate,
        })),
      });
      setToast({ type: "success", title: t("ai_assistant.notes.added", { count: added.length }) });
      onAdded();
    } catch (addError) {
      const problem = toAIError(addError);
      const card = problem.index === undefined ? undefined : kept[problem.index];
      if (card) pointAt([card], textOf(problem));
      else setError(textOf(problem));
      if (problem.code === "client_changed") {
        // The yes was for a client who doesn't see new work here anymore
        setClient(null);
        setShowsClient(false);
      }
      setIsAdding(false);
    }
  };

  return (
    <>
      <DialogMain>
        <NotesHeading title={title} />
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-4">
            <p ref={introRef} tabIndex={-1} className="text-body-xs-regular text-secondary outline-none">
              {t("ai_assistant.notes.check")}
            </p>
            <ul ref={listRef} className="flex flex-col gap-3">
              {drafts.map((draft) => (
                <SuggestionCard
                  key={draft.key}
                  projectId={projectId}
                  draft={draft}
                  onChange={(changes) => change(draft.key, changes)}
                />
              ))}
            </ul>
            {client && (
              <CheckboxField
                size="lg"
                label={t("ai_assistant.notes.show_client", { client: client.name })}
                description={t("ai_assistant.notes.show_client_hint")}
                checked={showsClient}
                onCheckedChange={setShowsClient}
              />
            )}
            {error && (
              <div role="alert">
                <Banner placement="inline" variant="danger" title={error} />
              </div>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {/* Long labels don't fit next to each other on a small phone */}
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time.form.cancel")}
            disabled={isAdding}
            onClick={onLeave}
          />
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("ai_assistant.notes.add", { count: kept.length })}
            loading={isAdding}
            disabled={!kept.length}
            onClick={() => void handleAdd()}
          />
        </div>
      </DialogActions>
    </>
  );
}

type Props = {
  workspaceSlug: string;
  projectId: string;
  /** A client's request is read as it is, so there's nothing to paste. */
  isRequest: boolean;
  isOpen: boolean;
  question: TQuestion<TAISuggestions>;
  onAsk: (notes: string) => void;
  onAdded: () => void;
  onClose: () => void;
};

/** Turns notes, or what a client asked for, into work items someone checks first. */
export function NotesDialog(props: Props) {
  const { workspaceSlug, projectId, isRequest, isOpen, question, onAsk, onAdded, onClose } = props;
  // states
  const [notes, setNotes] = useState("");
  const [isLeaving, setIsLeaving] = useState(false);
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const answer = question.status === "answered" ? question.answer : undefined;
  const hasCards = !!answer?.items.length;
  const isNothing = !!answer && !hasCards;
  const isAsking = question.status === "asking";
  const title = t(`ai_assistant.notes.${isRequest ? "request_title" : "title"}`);

  // The notes stay in here until they became work items, so closing by accident loses nothing
  const close = () => {
    setIsLeaving(false);
    onClose();
  };

  const askToLeave = () => (hasCards ? setIsLeaving(true) : close());

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) askToLeave();
      }}
      // A click next to the dialog is easily made while copying from another window
      disablePointerDismissal
    >
      <DialogContent size="md">
        {hasCards ? (
          <SuggestionCards
            key={answer.id}
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            title={title}
            answer={answer}
            onAdded={() => {
              onAdded();
              setNotes("");
              close();
            }}
            onLeave={askToLeave}
          />
        ) : (
          <>
            <DialogMain>
              <NotesHeading title={title} />
              <DialogBody>
                <div className="flex flex-col gap-4">
                  {isRequest ? (
                    <p className="text-body-xs-regular text-secondary">{t("ai_assistant.notes.reads_answers")}</p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <TextAreaField
                        size="lg"
                        label={t("ai_assistant.notes.paste")}
                        rows={10}
                        maxLength={MAX_NOTES}
                        value={notes}
                        readOnly={isAsking}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                      <p className="self-end text-caption-md-regular text-tertiary tabular-nums">
                        {t("ai_assistant.notes.counter", { count: notes.length, max: MAX_NOTES })}
                      </p>
                    </div>
                  )}
                  {isAsking && <AIWaiting />}
                  {question.status === "failed" && <AIErrorNote error={question.error} onRetry={() => onAsk(notes)} />}
                  {isNothing && (
                    <div role="status" className="flex flex-col gap-1">
                      <p className="text-body-sm-medium text-primary">
                        {t(`ai_assistant.notes.${isRequest ? "nothing_in_request" : "nothing"}`)}
                      </p>
                      {!isRequest && (
                        <p className="text-body-xs-regular text-tertiary">
                          {t("ai_assistant.notes.nothing_description")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </DialogBody>
            </DialogMain>
            <DialogActions>
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("ai_assistant.common.close")}
                onClick={close}
              />
              {!isRequest && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("ai_assistant.notes.find")}
                  loading={isAsking}
                  disabled={!notes.trim()}
                  onClick={() => onAsk(notes)}
                />
              )}
            </DialogActions>
          </>
        )}
        <ConfirmDialog
          isOpen={isLeaving}
          variant="warning"
          title={t("ai_assistant.notes.leave_title")}
          content={t("ai_assistant.notes.leave_description")}
          isSubmitting={false}
          primaryButtonText={{ default: t("ai_assistant.notes.leave") }}
          secondaryButtonText={t("ai_assistant.notes.stay")}
          handleClose={() => setIsLeaving(false)}
          handleSubmit={close}
        />
      </DialogContent>
    </Dialog>
  );
}
