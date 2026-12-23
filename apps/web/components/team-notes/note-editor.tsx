/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CommentBox } from "@plane/blocks/comment-box";
import { EIssueCommentAccessSpecifier } from "@plane/constants";
import type { EditorRefApi } from "@plane/editor";
import { useTranslation } from "@plane/i18n";
import type { TCantSee, TClientFile, TTeamNote, TTeamNotePayload } from "@plane/types";
import { isCommentEmpty } from "@plane/utils";
// components
import { ClientFilePicker } from "@/components/client-portal/common/file-picker";
import { LiteTextEditor } from "@/components/editor/lite-text";
import { IssueCommentToolbar } from "@/components/editor/lite-text/toolbar";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useFileSize } from "@/hooks/use-file-size";
// services
import type { TAnswerError } from "@/services/answers.service";
import { TeamNoteService } from "@/services/team-note.service";
// local imports
import { CantSeeDialog } from "./cant-see-dialog";

const teamNoteService = new TeamNoteService();

const EMPTY = "<p></p>";

type Props = {
  workspaceSlug: string;
  /** The deal, the client or the note, so every editor on the page has its own id */
  id: string;
  /** To change a note that's there already */
  note?: TTeamNote;
  onSave: (data: TTeamNotePayload) => Promise<unknown>;
  onCancel?: () => void;
};

/** Writes a note, with files and mentions. Mentioning someone tells them. */
export const NoteEditor = observer(function NoteEditor(props: Props) {
  const { workspaceSlug, id, note, onSave, onCancel } = props;
  // states
  const [html, setHtml] = useState(note?.html ?? EMPTY);
  const [files, setFiles] = useState<Pick<TClientFile, "id" | "name" | "size">[]>(note?.files ?? []);
  const [isUploading, setIsUploading] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [cantSee, setCantSee] = useState<TCantSee["people"]>();
  // refs
  const editorRef = useRef<EditorRefApi>(null);
  // store hooks
  const { getWorkspaceBySlug } = useWorkspace();
  // hooks
  const { maxFileSize } = useFileSize();
  const { t } = useTranslation();
  // derived values
  const canSave = !isCommentEmpty(html) && isReady && !isUploading && !isSaving;

  const save = async (addIds?: string[]): Promise<void> => {
    if (isCommentEmpty(html) || isUploading || isSaving) return;
    setIsSaving(true);
    try {
      await onSave({ html, file_ids: files.map((file) => file.id), ...(addIds ? { add_ids: addIds } : {}) });
      setCantSee(undefined);
      if (!note) {
        setHtml(EMPTY);
        setFiles([]);
        editorRef.current?.clearEditor();
      }
    } catch (error) {
      const { code, people } = error as TAnswerError & Partial<TCantSee>;
      if (code === "cant_see" && people) setCantSee(people);
      else {
        setCantSee(undefined);
        showTimeError(t("team_notes.not_saved"), error, t("client_portal.common.try_again"));
      }
    }
    setIsSaving(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape" && onCancel && !e.defaultPrevented) onCancel();
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    void save();
  };

  return (
    <div role="presentation" className="flex flex-col gap-2" onKeyDownCapture={handleKeyDown}>
      <CommentBox
        submitLabel={t(note ? "client_portal.common.save" : "team_notes.save")}
        onSubmit={() => void save()}
        canSubmit={canSave}
        isSubmitting={isSaving && !cantSee}
        toolbar={
          <IssueCommentToolbar
            accessSpecifier={EIssueCommentAccessSpecifier.INTERNAL}
            executeCommand={(item) =>
              // The items of the toolbar are the ones this editor knows, which their type doesn't say
              // @ts-expect-error type mismatch here
              editorRef.current?.executeMenuItemCommand({ itemKey: item.itemKey, ...item.extraProps })
            }
            handleSubmit={() => void save()}
            isCommentEmpty={!canSave}
            isSubmitting={isSaving}
            showAccessSpecifier={false}
            showSubmitButton={false}
            hasPictures={false}
            editorRef={isReady ? editorRef.current : null}
          />
        }
        editor={
          <LiteTextEditor
            editable
            workspaceId={getWorkspaceBySlug(workspaceSlug)?.id ?? ""}
            workspaceSlug={workspaceSlug}
            id={`note_${id}`}
            ref={editorRef}
            handleEditorReady={setIsReady}
            initialValue={note?.html ?? EMPTY}
            value={undefined}
            placeholder={t("team_notes.placeholder")}
            containerClassName="min-h-16 max-h-80 overflow-y-auto overscroll-contain"
            parentClassName="border-none p-2"
            variant="none"
            disabledExtensions={["image"]}
            onChange={(_json, next) => setHtml(next)}
            isSubmitting={isSaving}
            uploadFile={() => Promise.reject(new Error("Notes have no pictures"))}
            duplicateFile={() => Promise.reject(new Error("Notes have no pictures"))}
          />
        }
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <ClientFilePicker
            value={files}
            onChange={setFiles}
            uploadFile={(file) => teamNoteService.upload(workspaceSlug, file)}
            fileSizeLimit={maxFileSize}
            onUploadingChange={setIsUploading}
            disabled={isSaving}
          />
        </div>
        {onCancel && (
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            label={t("client_portal.common.cancel")}
            onClick={onCancel}
          />
        )}
      </div>
      <CantSeeDialog
        people={cantSee}
        isSaving={isSaving}
        onAnswer={(addIds) => void save(addIds)}
        onClose={() => setCantSee(undefined)}
      />
    </div>
  );
});
