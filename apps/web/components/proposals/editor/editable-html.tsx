/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
import { observer } from "mobx-react";
// plane imports
import type { EditorRefApi } from "@plane/editor";
import { cn, isCommentEmpty } from "@plane/utils";
// components
import { WriteButton } from "@/components/ai/write-button";
import { RichTextEditor } from "@/components/editor/rich-text";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";

const DISPLAY = { fontSize: "large-font", fontStyle: "sans-serif" } as const;

const NO_PICTURES = (): Promise<never> => Promise.reject(new Error("Proposals have no pictures"));

type Props = {
  workspaceSlug: string;
  proposalId: string;
  clientId: string | undefined;
  /** The part this text belongs to */
  partId: string;
  html: string;
  label: string;
  placeholder: string;
  onChange: (html: string) => void;
};

/** A text of a proposal, right where the client reads it. Give it another `key` to show a text from somewhere else. */
export const EditableHtml = observer(function EditableHtml(props: Props) {
  const { workspaceSlug, proposalId, clientId, partId, html, label, placeholder, onChange } = props;
  // refs
  const editorRef = useRef<EditorRefApi>(null);
  const isTouched = useRef(false);
  const latest = useRef(html);
  // store hooks
  const { getWorkspaceBySlug } = useWorkspace();

  const handleChange = (next: string): void => {
    // While loading, the editor puts its own marks in the text. That's nobody's change
    if (!isTouched.current) return;
    const text = isCommentEmpty(next) ? "" : next;
    if (text === latest.current) return;
    latest.current = text;
    onChange(text);
  };

  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-start gap-1"
      onFocusCapture={() => {
        isTouched.current = true;
      }}
    >
      <div
        className={cn(
          "-mx-2 min-w-0 flex-1 rounded-md px-2 py-1 focus-within:outline-2 focus-within:outline-accent-strong focus-within:outline-solid hover:bg-layer-transparent-hover focus-within:hover:bg-transparent",
          // On a phone the hint takes two lines, and it has no height of its own
          !html && "max-sm:min-h-14"
        )}
      >
        <RichTextEditor
          ref={editorRef}
          editable
          id={`proposal-${proposalId}-${partId}`}
          workspaceSlug={workspaceSlug}
          workspaceId={getWorkspaceBySlug(workspaceSlug)?.id ?? ""}
          initialValue={html || "<p></p>"}
          displayConfig={DISPLAY}
          containerClassName="border-none p-0!"
          placeholder={placeholder}
          showPlaceholderOnEmpty
          dragDropEnabled={false}
          disabledExtensions={["ai", "image", "issue-embed"]}
          // The client reads it, so there's nobody to mention
          searchMentionCallback={async () => ({})}
          uploadFile={NO_PICTURES}
          duplicateFile={NO_PICTURES}
          onChange={(_json, next) => handleChange(next)}
        />
      </div>
      {clientId && (
        <WriteButton
          workspaceSlug={workspaceSlug}
          place="proposal"
          proposal={{ id: proposalId, clientId }}
          getHtml={() => latest.current}
          onTake={(next) => {
            isTouched.current = true;
            editorRef.current?.setEditorValue(next, false);
            handleChange(next);
          }}
        />
      )}
    </div>
  );
});
