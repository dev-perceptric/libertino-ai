/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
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
  /** Something else is planned for later, so typing today's value again changes that. */
  isPlanned?: boolean;
  maxLength?: number;
  /** When someone starts, so a change by somebody else in the meantime is noticed */
  onStart?: () => void;
  /** What's wrong with it, in words for the reader. Nothing is saved then, and they stay in the cell. */
  check?: (text: string) => string | undefined;
  /** An `error` says what the server had against it */
  onSave: (text: string) => Promise<TSaveResult | { error: string }>;
  /** Moves the focus on after Enter. Without it, the focus stays here. */
  onDone?: () => void;
};

/** Text or a number that's changed right in a table. It saves when you leave it, and Escape puts the old one back. */
export function TextCell(props: Props) {
  const { label, cellId, shown, typed, placeholder, isNumber, isStrong, isPlanned, maxLength } = props;
  const { onStart, check, onSave, onDone } = props;
  // states
  const [draft, setDraft] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  const isStarting = useRef(false);
  // Walking through a cell isn't typing in it
  const hasTyped = useRef(false);
  // On its way to the server, so leaving the cell after Enter doesn't send it twice
  const saving = useRef<string | undefined>(undefined);
  // hooks
  const errorId = useId();
  const { t } = useTranslation();

  // Before the next key, so a fast typist replaces the old number instead of adding to it
  useLayoutEffect(() => {
    if (!isStarting.current) return;
    isStarting.current = false;
    inputRef.current?.select();
  });

  /** Answers with whether it's fine to move on. What the server says comes later. */
  const save = (isEnter = false): boolean => {
    const text = draft?.trim();
    if (text === undefined || (text === typed && !(isPlanned && hasTyped.current))) {
      setDraft(undefined);
      setError(undefined);
      return true;
    }
    if (saving.current === text) return true;
    const problem = check?.(text);
    setError(problem);
    if (problem) return false;
    void send(text, isEnter);
    return true;
  };

  const send = async (text: string, isEnter: boolean) => {
    saving.current = text;
    const result = await onSave(text);
    saving.current = undefined;
    if (typeof result === "string" && result !== "failed") {
      hasTyped.current = false;
      // Something typed since then stays
      setDraft((current) => (current === draft ? undefined : current));
      return;
    }
    setError(result === "failed" ? t("budgets.failed") : result.error);
    // Enter moved them on, so back to what needs fixing, unless they started on something else. After Tab they stay where
    // they went, or a server that keeps refusing would hold them here
    const active = document.activeElement;
    const isIdle = !active || active === document.body || (active instanceof HTMLInputElement && !active.value);
    if (isEnter && isIdle) inputRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" && e.key !== "Escape") return;
    // Enter also confirms a word in some languages
    if (e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (e.key === "Escape") {
      isStarting.current = draft !== typed;
      hasTyped.current = false;
      setDraft(typed);
      setError(undefined);
    } else if (save(true)) onDone?.();
  };

  return (
    <span className="flex w-full min-w-0 flex-col">
      <input
        ref={inputRef}
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        data-cell={cellId}
        autoComplete="off"
        inputMode={isNumber ? "decimal" : undefined}
        maxLength={maxLength}
        placeholder={placeholder}
        // The whole text, for a name that doesn't fit
        title={isNumber ? undefined : shown}
        value={draft ?? shown}
        onFocus={(e) => {
          onStart?.();
          if (draft === undefined) hasTyped.current = false;
          setDraft((current) => current ?? typed);
          if (isNumber) {
            const input = e.currentTarget;
            // With something typed before, nothing renders again
            if (draft === undefined) isStarting.current = true;
            else input.select();
            // A click puts the cursor somewhere after this, so select once more unless someone typed already
            requestAnimationFrame(() => {
              if (input.value === (draft ?? typed) && document.activeElement === input) input.select();
            });
          }
        }}
        onChange={(e) => {
          hasTyped.current = true;
          setDraft(e.target.value);
          setError(undefined);
        }}
        onBlur={() => save()}
        onKeyDown={handleKeyDown}
        className={cn(
          "h-10 w-full min-w-0 rounded-sm bg-transparent px-3 text-body-xs-regular text-ellipsis text-primary -outline-offset-2 outline-none placeholder:text-placeholder hover:bg-layer-transparent-hover focus:bg-transparent focus:outline-2 focus:outline-accent-strong focus:outline-solid",
          isNumber && "text-end tabular-nums",
          isStrong && "text-body-xs-medium",
          error && "outline-2 outline-danger-strong outline-solid focus:outline-danger-strong"
        )}
      />
      {error && (
        <span
          id={errorId}
          role="alert"
          // Narrow, so the columns stay about where they are
          className={cn(
            "w-32 min-w-full px-3 pb-1.5 text-caption-md-regular whitespace-normal text-danger-primary",
            isNumber && "text-end"
          )}
        >
          {error}
        </span>
      )}
    </span>
  );
}
