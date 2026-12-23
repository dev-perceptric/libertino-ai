/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
// plane imports
import { ApproverOutline, ClockOutline, LockOutline, ReplyOutline, StickyNoteOutline } from "@makeplane/propel/icons";

import { Spinner } from "@plane/blocks/spinner";
import { useTranslation } from "@plane/i18n";
import type { TEntryApproval } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { toHoursText } from "@/components/time-tracking/helper";
// local imports
import type { TCellPlace } from "./helper";
import { getCell } from "./helper";
import type { TCellDraft } from "./use-cell-saver";

export type TMove = "up" | "down" | "left" | "right";

const ICON = "size-3.5 shrink-0";

const APPROVAL_ICONS = {
  open: null,
  waiting: <ClockOutline className={cn(ICON, "text-tertiary")} />,
  sent_back: <ReplyOutline className={cn(ICON, "text-warning-primary")} />,
  approved: <ApproverOutline className={cn(ICON, "text-success-primary")} />,
} as const satisfies Record<TEntryApproval, React.ReactNode>;

const PROBLEMS: ReadonlySet<TCellDraft["status"]> = new Set(["failed", "bad", "ask"]);

export const isProblem = (draft: TCellDraft | undefined) => Boolean(draft && PROBLEMS.has(draft.status));

type Props = {
  id: string;
  place: TCellPlace;
  /** What it's for and which day, for people who can't see the grid. */
  label: string;
  draft: TCellDraft | undefined;
  /** Why it can't change. */
  lockText: string | undefined;
  asksApproval: boolean;
  /** On a phone the field is as wide as its card. */
  isWide?: boolean;
  /** Where the message about this cell is on the page. */
  messageId: string;
  onCommit: (text: string) => void;
  onReset: () => void;
  onTyping: () => void;
  onOpenEntries: () => void;
  onMove?: (move: TMove) => void;
  onFocusChange: (isFocused: boolean) => void;
};

/** Hours for one thing on one day. It saves when someone leaves it. */
export function WeekCell(props: Props) {
  const { id, place, label, draft, lockText, asksApproval, isWide, messageId } = props;
  const { onCommit, onReset, onTyping, onOpenEntries, onMove, onFocusChange } = props;
  // states
  const [typed, setTyped] = useState<string | undefined>();
  // refs
  // Enter leaves the cell twice: once itself, and once when the focus moves on
  const toSave = useRef<string | undefined>(undefined);
  // hooks
  const { t } = useTranslation();
  // derived values
  const cell = getCell(place);
  const entries = cell?.entries ?? [];
  const isMany = entries.length > 1;
  const isLocked = lockText !== undefined;
  const isReadOnly = isMany || isLocked;
  const hasNote = entries.some(({ note }) => note);
  const shown = draft?.text ?? toHoursText(cell?.minutes);
  const isBroken = draft?.status === "failed" || draft?.status === "bad";
  const approval = asksApproval && cell ? cell.approval : "open";
  const facts = [
    isMany && t("time_weeks.week.entries", { count: entries.length }),
    hasNote && t("time_weeks.week.has_note"),
    approval !== "open" && t(`time_weeks.approval.${approval}`),
    draft?.status === "saving" && t("time_weeks.week.saving"),
    lockText,
  ].filter(Boolean);

  const type = (text: string | undefined) => {
    toSave.current = text;
    setTyped(text);
  };

  const leave = () => {
    const text = toSave.current;
    if (text === undefined) return;
    type(undefined);
    onCommit(text);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    const isAll = selectionStart === 0 && selectionEnd === value.length;
    const isCaret = selectionStart === selectionEnd;
    const keys: Record<string, () => boolean | void> = {
      Enter: () => {
        if (event.metaKey || event.ctrlKey) {
          leave();
          onOpenEntries();
        } else if (isMany) onOpenEntries();
        else if (draft?.status === "ask" && typed === undefined) return false;
        else {
          leave();
          onMove?.("down");
        }
        return true;
      },
      Escape: () => {
        if (typed === undefined && !isProblem(draft)) return false;
        type(undefined);
        onReset();
        return true;
      },
      ArrowUp: () => onMove?.("up"),
      ArrowDown: () => onMove?.("down"),
      // Inside a number they move the caret
      ArrowLeft: () => (isAll || (isCaret && selectionStart === 0) ? onMove?.("left") : false),
      ArrowRight: () => (isAll || (isCaret && selectionEnd === value.length) ? onMove?.("right") : false),
    };
    const action = event.shiftKey ? undefined : keys[event.key];
    if (action && action() !== false) event.preventDefault();
  };

  const getIcon = () => {
    if (draft?.status === "saving") return <Spinner className="size-3.5" />;
    if (isLocked && cell && approval === "open") return <LockOutline className={cn(ICON, "text-tertiary")} />;
    return APPROVAL_ICONS[approval];
  };

  return (
    <div className="group/cell relative">
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1.5 flex items-center">
        {getIcon()}
      </span>
      <input
        id={id}
        type="text"
        autoComplete="off"
        aria-label={label}
        aria-invalid={isBroken || undefined}
        aria-describedby={isProblem(draft) ? `${id}-facts ${messageId}` : `${id}-facts`}
        readOnly={isReadOnly}
        placeholder={isReadOnly ? "" : "–"}
        value={typed ?? shown}
        className={cn(
          "h-9 w-full rounded-md border bg-transparent pr-2.5 pl-6 text-right text-body-xs-regular tabular-nums outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-accent-strong",
          isReadOnly ? "border-transparent" : "border-subtle",
          !isReadOnly && !isProblem(draft) && "hover:border-strong",
          isLocked ? "cursor-default bg-layer-1 text-secondary" : "text-primary",
          isMany && "cursor-pointer",
          isBroken && "border-danger-strong",
          draft?.status === "ask" && "border-warning-strong",
          isWide && "h-10 text-body-sm-regular"
        )}
        onFocus={(event) => {
          event.currentTarget.select();
          onFocusChange(true);
        }}
        onBlur={() => {
          onFocusChange(false);
          leave();
        }}
        onChange={(event) => {
          type(event.target.value);
          onTyping();
        }}
        onClick={isMany ? onOpenEntries : undefined}
        onKeyDown={handleKeyDown}
      />
      <span id={`${id}-facts`} className="sr-only">
        {facts.join(", ")}
      </span>
      {entries.length > 0 && !isWide && (
        // The keyboard has Ctrl+Enter for this, so Tab goes from day to day
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("time_weeks.week.open_entries", { name: label })}
          className={cn(
            "absolute -top-1.5 -right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full",
            !hasNote && "opacity-0 group-hover/cell:opacity-100"
          )}
          onClick={onOpenEntries}
        >
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full border border-subtle bg-surface-1 text-secondary shadow-raised-100",
              hasNote && "border-accent-strong text-accent-primary"
            )}
          >
            <StickyNoteOutline className="size-2.5" aria-hidden />
          </span>
        </button>
      )}
    </div>
  );
}
