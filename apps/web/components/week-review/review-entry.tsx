/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { EditOutline, MoreHorizontalOutline, UndoOutline, WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TReviewEntry } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { ApprovalBadge } from "@/components/time-tracking/approval-badge";
import { useDuration } from "@/components/time-tracking/helper";
import { useDates } from "@/components/project-overview/helper";
// local imports
import type { TOldEntry } from "./helper";
import { getAnchorId, getDifferences } from "./helper";
import { LineDialog } from "./line-dialog";
import { ReopenDialog } from "./reopen-dialog";

const LONGEST_NOTE = 500;

type Props = {
  workspaceSlug: string;
  weekId: string;
  entry: TReviewEntry;
  /** How it was when it was sent back, or when the reader last saw it. */
  old: TOldEntry | null | undefined;
  /** It came in while someone was looking. */
  isNew: boolean;
  canDecide: boolean;
  canReopen: boolean;
  /** What to change. Undefined while it isn't sent back. */
  note: string | undefined;
  isNoteMissing: boolean;
  onNoteChange: (note: string | undefined) => void;
  onReload: () => Promise<unknown>;
};

/** One entry of a week, with what's good to know, and a note to send it back with. */
export function ReviewEntry(props: Props) {
  const { workspaceSlug, weekId, entry, old, isNew, canDecide, canReopen, note, isNoteMissing } = props;
  const { onNoteChange, onReload } = props;
  // states
  const [open, setOpen] = useState<"line" | "reopen" | undefined>();
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const formatDuration = useDuration();
  // derived values
  const [itemKey] = entry.work_item.split(" ");
  const name = entry.work_item || entry.note || t("time_weeks.entry.no_note");
  const isSentBack = note !== undefined;
  const isWaiting = entry.approval === "waiting";
  const canFixLine = entry.can_fix && entry.can_open;
  const showsReopen = canReopen && entry.approval === "approved";
  const was = getDifferences(entry, old).map((key) => {
    const value = old?.[key];
    if (key === "date") return formatDate(String(value));
    if (key === "minutes") return formatDuration(Number(value));
    if (key === "billable_minutes") return t("budgets.entry.billed_of", { billed: formatDuration(Number(value)) });
    return value || t(key === "note" ? "time_weeks.entry.no_note" : "time_weeks.review.nothing");
  });

  return (
    <li
      id={getAnchorId(entry.id)}
      tabIndex={-1}
      className={cn(
        "flex scroll-mt-4 flex-col gap-3 px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset",
        isSentBack && "bg-warning-subtle"
      )}
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {entry.issue_id && entry.can_open ? (
              <Link
                href={`/${workspaceSlug}/browse/${itemKey}/`}
                className="min-w-0 rounded-sm text-body-xs-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
              >
                {name}
              </Link>
            ) : (
              <span className="min-w-0 text-body-xs-medium break-words text-primary">{name}</span>
            )}
            {isNew && <Badge variant="brand" size="sm" label={t("time_weeks.review.new")} />}
            {!isWaiting && <ApprovalBadge approval={entry.approval} />}
          </span>
          <span className="text-caption-md-regular break-words text-tertiary">
            {[entry.project_name, entry.line_name].filter(Boolean).join(" · ")}
          </span>
          {entry.work_item && entry.note && (
            <span className="text-body-xs-regular break-words text-secondary">{entry.note}</span>
          )}
          {was.length > 0 && (
            <span className="text-caption-md-medium break-words text-accent-primary">
              {t("time_weeks.changes.was", { before: was.join(", ") })}
            </span>
          )}
          {entry.sent_back_note && (
            <span className="text-caption-md-regular break-words text-secondary">
              {t("time_weeks.entry.to_change", { note: entry.sent_back_note })}
            </span>
          )}
          {entry.marks.map((mark) => (
            <span key={mark} className="flex items-center gap-1.5 text-caption-md-regular text-warning-primary">
              <WarningTriangleOutline className="size-3 shrink-0" aria-hidden />
              {t(`time_weeks.review.marks.${mark}`)}
            </span>
          ))}
        </div>
        <div className="ml-auto flex items-start gap-2">
          <span className="flex flex-col items-end py-1 tabular-nums">
            <span className="text-body-xs-medium text-primary">{formatDuration(entry.minutes)}</span>
            {entry.client_id && entry.billed_minutes !== entry.minutes && (
              <span className="text-caption-md-regular text-tertiary">
                {entry.billed_minutes
                  ? t("budgets.entry.billed_of", { billed: formatDuration(entry.billed_minutes) })
                  : t("time.not_billed")}
              </span>
            )}
          </span>
          {canDecide && isWaiting && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t(isSentBack ? "time_weeks.review.keep" : "approvals.send_back")}
              aria-label={`${t(isSentBack ? "time_weeks.review.keep" : "approvals.send_back")}: ${name}`}
              aria-expanded={isSentBack}
              onClick={() => onNoteChange(isSentBack ? undefined : "")}
            />
          )}
          {(canFixLine || showsReopen) && (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="md"
                    aria-label={`${t("aria_labels.common.more_actions")}: ${name}`}
                    icon={<Icon icon={MoreHorizontalOutline} />}
                  />
                }
              />
              <MenuContent side="bottom" align="end">
                {canFixLine && (
                  <MenuItem
                    icon={<Icon icon={EditOutline} />}
                    label={t("time_weeks.review.change_line")}
                    onClick={() => setOpen("line")}
                  />
                )}
                {showsReopen && (
                  <MenuItem
                    icon={<Icon icon={UndoOutline} />}
                    label={t("time_weeks.reopen.action")}
                    onClick={() => setOpen("reopen")}
                  />
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>
      {isSentBack && (
        <TextAreaField
          size="lg"
          name={`note-${entry.id}`}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          autoResize
          maxRows={6}
          maxLength={LONGEST_NOTE}
          required
          label={t("time_weeks.review.note")}
          value={note}
          error={isNoteMissing ? t("time_weeks.review.note_missing") : undefined}
          onChange={(event) => onNoteChange(event.target.value)}
        />
      )}
      <LineDialog
        workspaceSlug={workspaceSlug}
        entry={entry}
        isOpen={open === "line"}
        onClose={() => setOpen(undefined)}
        onSaved={onReload}
      />
      <ReopenDialog
        workspaceSlug={workspaceSlug}
        weekId={weekId}
        entryId={entry.id}
        name={entry.user_name}
        isOpen={open === "reopen"}
        onClose={() => setOpen(undefined)}
        onDone={onReload}
      />
    </li>
  );
}
