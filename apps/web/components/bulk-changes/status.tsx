/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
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
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { LinearProgress } from "@makeplane/propel/components/linear-progress";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import type { TReceivedBulkChange } from "@/hooks/use-bulk-change";
import { isBulkChangeBusy, useBulkChange } from "@/hooks/use-bulk-change";
// local imports
import { focusList, STATUS_ID } from "./focus";
import { SkippedList } from "./skipped-list";

const SECOND = 1000;
/** How long the last word after an undo stays. */
const UNDONE_FOR = 10 * SECOND;

const countSkipped = (change: TReceivedBulkChange): number =>
  change.skipped.reduce((total, { count }) => total + count, 0);

type TMessage = (change: TReceivedBulkChange, secondsLeft: number) => [key: string, values?: Record<string, number>];

const MESSAGES: Readonly<Record<TReceivedBulkChange["state"], TMessage>> = {
  waiting: ({ changed, total }) => ["running", { done: changed, total }],
  running: ({ changed, total }) => ["running", { done: changed, total }],
  undoing: ({ changed }) => ["undoing", { total: changed }],
  done: ({ kind, changed }) => [kind === "move_dates" ? "set" : kind, { count: changed }],
  failed: ({ changed, total }, secondsLeft) => [
    changed && secondsLeft ? "stopped" : "stopped_final",
    { done: changed, total },
  ],
  undone: ({ kept }) => (kept ? ["undone_except", { count: kept }] : ["undone"]),
};

const ChangeStatus = observer(function ChangeStatus(props: {
  workspaceSlug: string;
  change: TReceivedBulkChange;
  onShowSkipped: () => void;
}) {
  const { workspaceSlug, change, onShowSkipped } = props;
  // refs
  const stripRef = useRef<HTMLElement>(null);
  // states
  const [now, setNow] = useState(change.receivedAt);
  const [isUndoing, setIsUndoing] = useState(false);
  // hooks
  const { undo, dismiss } = useBulkChange(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const isBusy = isBulkChangeBusy(change);
  const age = Math.max(now - change.receivedAt, 0);
  const secondsLeft = Math.max(Math.ceil(change.undo_seconds_left - age / SECOND), 0);
  const isOver = (change.state === "done" && !secondsLeft) || (change.state === "undone" && age >= UNDONE_FOR);
  const skipped = change.state === "done" || change.state === "failed" ? countSkipped(change) : 0;
  const [key, values] = MESSAGES[change.state](change, secondsLeft);
  const message = t(`bulk_changes.status.${key}`, values);

  // Its buttons come and go, so whoever was on one of them stays here
  const keepFocus = (): void => stripRef.current?.focus();
  const leave = useCallback((): void => {
    const hadFocus = stripRef.current?.contains(document.activeElement);
    dismiss();
    if (hadFocus) focusList();
  }, [dismiss]);

  useEffect(() => {
    if (isBusy) return;
    const timer = setInterval(() => setNow(Date.now()), SECOND);
    return () => clearInterval(timer);
  }, [isBusy]);

  // While it's being undone, the server's answer is still on its way
  useEffect(() => {
    if (isOver && !isUndoing) leave();
  }, [leave, isOver, isUndoing]);

  const handleUndo = async (): Promise<void> => {
    setIsUndoing(true);
    try {
      keepFocus();
      await undo();
    } catch (error) {
      showErrorToast(t("bulk_changes.status.undo_failed"), error, t("bulk_changes.common.check_connection"));
    }
    setIsUndoing(false);
  };

  return (
    <section
      ref={stripRef}
      id={STATUS_ID}
      tabIndex={-1}
      aria-label={t("bulk_changes.status.label")}
      className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-subtle bg-surface-2 px-page-x py-2 -outline-offset-2"
    >
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
        <p className="text-body-xs-medium text-primary tabular-nums">
          {/* Only what changes for good is read out. The bar below has the numbers */}
          <span role="status" className={isBusy ? "sr-only" : undefined}>
            {isBusy ? t(`bulk_changes.status.${key}`, { ...values, done: 0 }) : message}
          </span>
          {isBusy && <span aria-hidden>{message}</span>}
          {skipped > 0 && (
            <>
              {" "}
              <span className="text-secondary">{t("bulk_changes.status.skipped", { count: skipped })}</span>{" "}
              <button
                type="button"
                className="rounded-sm text-accent-primary underline underline-offset-2 hover:no-underline pointer-coarse:py-1"
                onClick={onShowSkipped}
              >
                {t("bulk_changes.status.why")}
              </button>
            </>
          )}
        </p>
        {isBusy && (
          <LinearProgress
            size="sm"
            variant="brand"
            showValue={false}
            indeterminate={change.state !== "running"}
            value={change.changed}
            max={change.total}
            aria-label={t("bulk_changes.status.progress")}
          />
        )}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {secondsLeft > 0 && change.changed > 0 && ["done", "failed"].includes(change.state) && (
          <>
            <span aria-hidden className="text-body-xs-regular text-tertiary tabular-nums">
              {t("bulk_changes.status.seconds", { count: secondsLeft })}
            </span>
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("bulk_changes.status.undo")}
              loading={isUndoing}
              onClick={() => void handleUndo()}
            />
          </>
        )}
        {!isBusy && (
          <IconButton
            variant="ghost"
            size="md"
            aria-label={t("bulk_changes.status.close")}
            icon={<Icon icon={CloseOutline} />}
            onClick={leave}
          />
        )}
      </div>
    </section>
  );
});

/** How the last change to many work items went, on every page. The place to undo it. */
export const BulkChangeStatus = observer(function BulkChangeStatus() {
  // states
  const [shown, setShown] = useState<{ skipped: TReceivedBulkChange["skipped"]; isOpen: boolean } | undefined>();
  // router
  const { workspaceSlug: routerWorkspaceSlug } = useParams();
  const workspaceSlug = routerWorkspaceSlug?.toString() ?? "";
  // hooks
  const { change } = useBulkChange(workspaceSlug);
  const { t } = useTranslation();

  return (
    <>
      {change && (
        <ChangeStatus
          key={change.id}
          workspaceSlug={workspaceSlug}
          change={change}
          onShowSkipped={() => setShown({ skipped: change.skipped, isOpen: true })}
        />
      )}
      {/* Stays open when the time to undo runs out */}
      <Dialog
        open={!!shown?.isOpen}
        onOpenChange={(isOpen) => setShown((current) => current && { ...current, isOpen })}
      >
        <DialogContent size="sm">
          <DialogMain>
            <DialogHeader>
              <DialogHeading>
                <DialogTitle>{t("bulk_changes.status.why_title")}</DialogTitle>
              </DialogHeading>
            </DialogHeader>
            <DialogBody tabIndex={0}>{shown && <SkippedList skipped={shown.skipped} />}</DialogBody>
          </DialogMain>
          <DialogActions>
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("bulk_changes.status.close")}
              onClick={() => setShown((current) => current && { ...current, isOpen: false })}
            />
          </DialogActions>
        </DialogContent>
      </Dialog>
    </>
  );
});
