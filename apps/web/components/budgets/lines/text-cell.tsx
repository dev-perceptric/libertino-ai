/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
// plane imports
import { cn } from "@plane/utils";
// local imports
import type { TSaveResult } from "../use-budget-changes";

type Props = {
  /** Says which line and column this is */
  label: string;
  /** Lets the table move the focus here */
  cellId?: string;
  /** What the cell shows */
  shown: string;
  /** What someone starts typing with */
  typed: string;
  placeholder?: string;
  isNumber?: boolean;
  isStrong?: boolean;
  maxLength?: number;
  /** When someone starts, so a change by somebody else in the meantime is noticed */
  onStart?: () => void;
  onSave: (text: string) => Promise<TSaveResult>;
  /** After Enter */
  onDone?: () => void;
};

/** Text or a number that's changed right in a table. It saves when you leave it, and Escape puts the old one back. */
export function TextCell(props: Props) {
  const { label, cellId, shown, typed, placeholder, isNumber, isStrong, maxLength, onStart, onSave, onDone } = props;
  // states
  const [draft, setDraft] = useState<string | undefined>();
  const [isInvalid, setIsInvalid] = useState(false);
  // refs
  const isLeaving = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isStarting = useRef(false);

  // Before the next key, so a fast typist replaces the old number instead of adding to it
  useLayoutEffect(() => {
    if (!isStarting.current) return;
    isStarting.current = false;
    inputRef.current?.select();
  });

  const save = async () => {
    if (isLeaving.current) return;
    if (draft === undefined || draft.trim() === typed) {
      setDraft(undefined);
      setIsInvalid(false);
      return;
    }
    const result = await onSave(draft.trim());
    setIsInvalid(result === "failed");
    // Something typed since then stays
    if (result !== "failed") setDraft((current) => (current === draft ? undefined : current));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" && e.key !== "Escape") return;
    // Enter also confirms a word in some languages
    if (e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (e.key === "Escape") {
      setDraft(undefined);
      setIsInvalid(false);
      isLeaving.current = true;
    }
    e.currentTarget.blur();
    isLeaving.current = false;
    if (e.key === "Enter") onDone?.();
  };

  return (
    <input
      ref={inputRef}
      aria-label={label}
      aria-invalid={isInvalid}
      data-cell={cellId}
      autoComplete="off"
      inputMode={isNumber ? "decimal" : undefined}
      maxLength={maxLength}
      placeholder={placeholder}
      value={draft ?? shown}
      onFocus={(e) => {
        onStart?.();
        setDraft((current) => current ?? typed);
        if (isNumber) {
          const input = e.currentTarget;
          isStarting.current = true;
          // A click puts the cursor somewhere after this, so select once more unless someone typed already
          requestAnimationFrame(() => {
            if (input.value === typed && document.activeElement === input) input.select();
          });
        }
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        setIsInvalid(false);
      }}
      onBlur={() => void save()}
      onKeyDown={handleKeyDown}
      className={cn(
        "h-10 w-full min-w-0 rounded-sm bg-transparent px-3 text-body-xs-regular text-primary -outline-offset-2 outline-none placeholder:text-placeholder hover:bg-layer-transparent-hover focus:bg-transparent focus:outline-2 focus:outline-accent-strong",
        isNumber && "text-end tabular-nums",
        isStrong && "text-body-xs-medium",
        isInvalid && "outline-2 outline-danger-strong focus:outline-danger-strong"
      )}
    />
  );
}
