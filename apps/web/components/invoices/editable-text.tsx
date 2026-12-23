/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
// plane imports
import { cn } from "@plane/utils";
// local imports
import type { TDraftResult } from "./use-draft";
import { getError } from "./use-draft";

type Props = {
  label: string;
  value: string;
  placeholder?: string;
  maxLength: number;
  /** What's wrong with it. Nothing is saved then. */
  check?: (text: string) => string | undefined;
  onSave: (text: string) => Promise<TDraftResult>;
};

/** Text that's changed right where it is, over as many lines as it needs. Enter saves it, Shift and Enter start a line. */
export function EditableText(props: Props) {
  const { label, value, placeholder, maxLength, check, onSave } = props;
  // states
  const [draft, setDraft] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  // refs
  const savingRef = useRef<string | undefined>(undefined);
  // hooks
  const errorId = useId();

  const save = async () => {
    const text = draft?.trim();
    if (text === undefined || text === savingRef.current) return;
    if (text === value) {
      setDraft(undefined);
      setError(undefined);
      return;
    }
    const wrong = check?.(text);
    setError(wrong);
    if (wrong) return;
    savingRef.current = text;
    const problem = getError(await onSave(text));
    savingRef.current = undefined;
    setError(problem);
    // Something typed since then stays, and so does what wasn't saved
    if (!problem) setDraft((current) => (current === draft ? undefined : current));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also confirms a word in some languages
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && draft !== undefined) {
      e.preventDefault();
      setDraft(undefined);
      setError(undefined);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void save();
    }
  };

  return (
    <span className="flex w-full min-w-0 flex-col">
      <textarea
        rows={1}
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        placeholder={placeholder}
        maxLength={maxLength}
        value={draft ?? value}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(undefined);
        }}
        onBlur={() => void save()}
        onKeyDown={handleKeyDown}
        className={cn(
          "field-sizing-content min-h-9 w-full resize-none rounded-sm bg-transparent px-2 py-2 text-body-xs-regular wrap-anywhere text-primary -outline-offset-2 outline-none placeholder:text-placeholder hover:bg-layer-transparent-hover focus:bg-transparent focus:outline-2 focus:outline-accent-strong focus:outline-solid",
          error && "outline-2 outline-danger-strong outline-solid focus:outline-danger-strong"
        )}
      />
      {error && (
        <span id={errorId} role="alert" className="px-2 pb-1.5 text-caption-md-regular text-danger-primary">
          {error}
        </span>
      )}
    </span>
  );
}
