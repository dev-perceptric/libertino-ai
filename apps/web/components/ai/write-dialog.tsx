/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { ReactNode, SyntheticEvent } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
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
import { TextArea } from "@makeplane/propel/components/text-area";
import { useTranslation } from "@plane/i18n";
import type { TAIKeptKind, TAIWriteAnswer, TAIWritePlace } from "@plane/types";
// components
import { RichTextEditor } from "@/components/editor/rich-text";
import { getIntlLocale } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
// services
import { WorkspaceService } from "@/services/workspace.service";
// local imports
import { AIErrorNote } from "./ai-error";
import { hasWords, htmlToText, textToHtml } from "./text";
import type { TQuestion } from "./use-question";
import { AIWaiting } from "./waiting";

const workspaceService = new WorkspaceService();

/** Parts of a page the editor in here can't show. The answer has them, so it can't be changed here. */
const PAGE_ONLY: ReadonlySet<TAIKeptKind> = new Set<TAIKeptKind>(["block", "work_item"]);

type TPaneProps = { title: string; headingRef?: React.Ref<HTMLHeadingElement>; children: ReactNode };

function Pane(props: TPaneProps) {
  const { title, headingRef, children } = props;
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 ref={headingRef} tabIndex={-1} className="text-body-xs-medium text-tertiary outline-none">
        {title}
      </h3>
      <div className="min-h-24 flex-1 rounded-lg border border-subtle bg-layer-2 p-3 text-body-sm-regular text-primary">
        {children}
      </div>
    </section>
  );
}

/** New files belong in the real text, where they're kept. */
const blockFiles = (event: SyntheticEvent, files: DataTransfer | null) => {
  if (!files?.files.length) return;
  event.preventDefault();
  event.stopPropagation();
};

type TWriteDialogProps = {
  workspaceSlug: string;
  projectId: string;
  place: TAIWritePlace;
  title: string;
  before: string;
  isAnswer: boolean;
  isOpen: boolean;
  question: TQuestion<TAIWriteAnswer>;
  onRetry: () => void;
  onClose: () => void;
  onTake: (html: string, actionId: string) => void;
};

function Heading({ title }: { title: string }) {
  return (
    <DialogHeader>
      <DialogHeading>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeading>
    </DialogHeader>
  );
}

function Result(props: TWriteDialogProps & { answer: TAIWriteAnswer }) {
  const { workspaceSlug, projectId, place, title, before, isAnswer, answer, onRetry, onClose, onTake } = props;
  const isPlain = place === "update";
  // states
  const [text, setText] = useState(() => (isPlain ? htmlToText(answer.html) : ""));
  const [html, setHtml] = useState(answer.html);
  // refs
  const headingRef = useRef<HTMLHeadingElement>(null);
  // hooks
  const { t, currentLocale } = useTranslation();
  const { getWorkspaceBySlug } = useWorkspace();
  // derived values
  const editorProps = { workspaceSlug, projectId, workspaceId: getWorkspaceBySlug(workspaceSlug)?.id ?? "" };
  const list = new Intl.ListFormat(getIntlLocale(currentLocale), { type: "conjunction" });
  const isLocked = place === "page" && answer.kept_as_is.some((kind) => PAGE_ONLY.has(kind));
  const isEmpty = isPlain ? !text.trim() : !hasWords(html);

  useEffect(() => headingRef.current?.focus(), []);

  const labelOf = ({ kind, text: words }: TAIWriteAnswer["changed"][number]) =>
    words || (kind in KEPT_LABELS ? t(KEPT_LABELS[kind as TAIKeptKind]) : "");
  const changed = [...new Set(answer.changed.map(labelOf))].filter(Boolean);

  return (
    <>
      <DialogMain>
        <Heading title={title} />
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-4">
            {!!changed.length && (
              <div className="flex flex-col gap-2 rounded-lg border border-warning-strong bg-warning-subtle p-3">
                <p className="text-body-xs-medium text-primary">{t("ai_assistant.write.changed")}</p>
                <ul className="flex flex-wrap gap-1.5">
                  {changed.map((label) => (
                    <li key={label} className="max-w-full min-w-0">
                      <Badge size="md" variant="neutral" label={label} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <Pane title={t(`ai_assistant.write.${isAnswer ? "your_points" : "before"}`)}>
                {!hasWords(before) ? (
                  <p className="text-tertiary">{t("ai_assistant.write.no_points")}</p>
                ) : isPlain ? (
                  <p className="break-words whitespace-pre-line">{htmlToText(before)}</p>
                ) : (
                  <RichTextEditor
                    {...editorProps}
                    editable={false}
                    id={`ai-before-${answer.id}`}
                    initialValue={before}
                    containerClassName="border-none p-0!"
                  />
                )}
              </Pane>
              <Pane title={t("ai_assistant.write.after")} headingRef={headingRef}>
                {isPlain ? (
                  <div className="flex">
                    <TextArea
                      size="xl"
                      surface="inline"
                      autoResize
                      aria-label={t("ai_assistant.write.after")}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </div>
                ) : isLocked ? (
                  <RichTextEditor
                    {...editorProps}
                    editable={false}
                    id={`ai-after-${answer.id}`}
                    initialValue={answer.html}
                    containerClassName="border-none p-0!"
                  />
                ) : (
                  <div
                    role="presentation"
                    onPasteCapture={(e) => blockFiles(e, e.clipboardData)}
                    onDropCapture={(e) => blockFiles(e, e.dataTransfer)}
                  >
                    <RichTextEditor
                      {...editorProps}
                      editable
                      id={`ai-after-${answer.id}`}
                      initialValue={answer.html}
                      containerClassName="border-none p-0!"
                      disabledExtensions={["slash-commands"]}
                      dragDropEnabled={false}
                      onChange={(_json, changedHtml) => setHtml(changedHtml)}
                      searchMentionCallback={(payload) =>
                        workspaceService.searchEntity(workspaceSlug, { ...payload, project_id: projectId })
                      }
                      uploadFile={async () => ""}
                      duplicateFile={async (assetId) => assetId}
                    />
                  </div>
                )}
              </Pane>
            </div>
            {!!answer.kept_as_is.length && (
              <p className="text-caption-md-regular text-tertiary">
                {t("ai_assistant.write.kept", {
                  things: list.format(answer.kept_as_is.map((kind) => t(`ai_assistant.write.kept_kinds.${kind}`))),
                })}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {/* Three long labels don't fit next to each other on a small phone */}
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            label={t("ai_assistant.common.try_again")}
            onClick={onRetry}
          />
          <Button variant="secondary" size="md" stretch="auto" label={t("ai_assistant.write.keep")} onClick={onClose} />
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("ai_assistant.write.use")}
            disabled={isEmpty}
            onClick={() => {
              onTake(isPlain ? textToHtml(text) : html, answer.id);
              onClose();
            }}
          />
        </div>
      </DialogActions>
    </>
  );
}

const KEPT_LABELS: Record<TAIKeptKind, string> = {
  table: "ai_assistant.write.changed_kinds.table",
  image: "ai_assistant.write.changed_kinds.image",
  checklist: "ai_assistant.write.changed_kinds.checklist",
  code: "ai_assistant.write.changed_kinds.code",
  work_item: "ai_assistant.write.changed_kinds.work_item",
  block: "ai_assistant.write.changed_kinds.block",
};

/** The old text next to the new one. Nothing changes in the real text until someone presses "Use this". */
export function WriteDialog(props: TWriteDialogProps) {
  const { title, isOpen, question, onRetry, onClose } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg" data-ai-help>
        {question.status === "answered" ? (
          <Result key={question.answer.id} {...props} answer={question.answer} />
        ) : (
          <>
            <DialogMain>
              <Heading title={title} />
              <DialogBody>
                {question.status === "asking" && <AIWaiting />}
                {question.status === "failed" && <AIErrorNote error={question.error} onRetry={onRetry} />}
              </DialogBody>
            </DialogMain>
            <DialogActions>
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("ai_assistant.write.keep")}
                onClick={onClose}
              />
            </DialogActions>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
