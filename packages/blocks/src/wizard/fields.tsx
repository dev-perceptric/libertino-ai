/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
// plane imports
import { TickOutline } from "@makeplane/propel/icons";
import { cn } from "@plane/utils";
// local imports
import { useWizardStep } from "./context";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const FIELD_CLASS_NAME =
  "w-full border-0 border-b-2 border-subtle-1 bg-transparent px-0 py-2 text-20 text-primary outline-none transition-colors duration-200 placeholder:text-placeholder hover:border-strong focus:border-accent-strong aria-invalid:border-danger-strong";

const useFieldProps = () => {
  const { titleId, descriptionId, errorId } = useWizardStep();
  return {
    "aria-labelledby": titleId,
    "aria-describedby": [descriptionId, errorId].filter(Boolean).join(" ") || undefined,
    "aria-invalid": errorId ? true : undefined,
  };
};

type WizardInputProps = Omit<ComponentProps<"input">, "className" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
};

/** A one-line answer in large type. The question above it is its label. */
export function WizardInput({ onChange, ...props }: WizardInputProps) {
  return (
    <input
      autoComplete="off"
      {...useFieldProps()}
      {...props}
      className={FIELD_CLASS_NAME}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

type WizardTextAreaProps = Omit<ComponentProps<"textarea">, "className" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
};

/** A longer answer that grows as it's written. */
export function WizardTextArea({ onChange, ...props }: WizardTextAreaProps) {
  return (
    <textarea
      rows={3}
      {...useFieldProps()}
      {...props}
      className={cn(FIELD_CLASS_NAME, "field-sizing-content max-h-[40dvh] min-h-24 resize-none")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export type TWizardOption = { value: string; label: string; description?: ReactNode };

type WizardChoicesProps = {
  options: TWizardOption[];
  value: string | undefined;
  onChange: (value: string) => void;
  /**
   * Whether a letter picks an answer. Turn it off next to a search field, where people type. The keyboard then starts
   * wherever `data-wizard-focus` is.
   */
  hasLetters?: boolean;
};

/** Answers to pick from, by click or by letter. Picking one moves on to the next question. */
export function WizardChoices(props: WizardChoicesProps) {
  const { options, value, onChange, hasLetters = true } = props;
  const { titleId, descriptionId, errorId, advance } = useWizardStep();
  const hasValue = options.some((option) => option.value === value);

  const pick = (option: TWizardOption) => {
    onChange(option.value);
    advance();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
    const position = buttons.indexOf(e.target as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      buttons.at((position + (e.key === "ArrowDown" ? 1 : -1)) % buttons.length)?.focus();
      return;
    }
    const letter = hasLetters && e.key.length === 1 ? LETTERS.indexOf(e.key.toUpperCase()) : -1;
    const option = letter >= 0 ? options[letter] : undefined;
    if (!option) return;
    e.preventDefault();
    buttons[letter]?.focus();
    pick(option);
  };

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={[descriptionId, errorId].filter(Boolean).join(" ") || undefined}
      onKeyDown={handleKeyDown}
      className="flex flex-col gap-2"
    >
      {options.map((option, index) => {
        const isPicked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isPicked}
            // Where the keyboard starts: the picked answer, or the first one
            data-wizard-focus={hasLetters && (isPicked || (!hasValue && index === 0)) ? "" : undefined}
            onClick={() => pick(option)}
            className={cn(
              "group flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-[background-color,border-color,scale] duration-150 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid active:scale-[0.99] motion-reduce:transition-none",
              isPicked ? "border-accent-strong bg-accent-primary/10" : "border-subtle bg-layer-2 hover:bg-layer-2-hover"
            )}
          >
            {hasLetters && index < LETTERS.length && (
              <span
                aria-hidden
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-sm border text-caption-md-medium transition-colors duration-150",
                  isPicked
                    ? "border-accent-strong bg-accent-primary text-on-color"
                    : "border-subtle-1 bg-surface-1 text-secondary"
                )}
              >
                {LETTERS[index]}
              </span>
            )}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-body-md-medium wrap-anywhere text-primary">{option.label}</span>
              {option.description && <span className="text-body-xs-regular text-tertiary">{option.description}</span>}
            </span>
            <TickOutline
              aria-hidden
              className={cn(
                "size-5 shrink-0 text-accent-primary transition-[opacity,scale] duration-200 motion-reduce:transition-none",
                isPicked ? "scale-100 opacity-100" : "scale-[0.25] opacity-0"
              )}
            />
          </button>
        );
      })}
    </div>
  );
}
