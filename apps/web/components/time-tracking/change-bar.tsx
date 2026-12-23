/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  BillingsOutline,
  DollarOutline,
  ClockOutline,
  DeleteOutline,
  WorkItemsOutline,
} from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeChanged } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useModules } from "@/hooks/use-modules";
import { useReloadTime, useTimer } from "@/hooks/use-time-tracking";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import type { TChangeKind } from "./change-dialog";
import { ChangeTimeDialog } from "./change-dialog";
import { getTimeError, useDuration } from "./helper";
import { LeftOutDialog } from "./left-out-dialog";

const timeWeeksService = new TimeWeeksService();

/** The most entries the server changes at once. */
export const MAX_CHANGED = 1000;

const ICONS = {
  line: DollarOutline,
  work_item: WorkItemsOutline,
  billable: BillingsOutline,
  billed: ClockOutline,
} as const satisfies Record<TChangeKind, unknown>;

type Props = {
  workspaceSlug: string;
  picked: string[];
  /** How many there are in this period altogether. */
  total: number;
  /** The projects of the picked entries, for their lines. */
  projectIds: string[];
  /** The last day of the picked entries. */
  day?: string;
  /** Someone who sees amounts, or runs a project, can bill other hours than were worked. */
  canBill: boolean;
  /** Shown once everything on the page is picked. */
  onPickAll?: () => Promise<void>;
  onClear: () => void;
};

/** What's picked in the list of time, and what to do with it. */
export function ChangeBar(props: Props) {
  const { workspaceSlug, picked, total, projectIds, day, canBill, onPickAll, onClear } = props;
  // states
  const [open, setOpen] = useState<TChangeKind | "delete" | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  const [isPicking, setIsPicking] = useState(false);
  const [answer, setAnswer] = useState<TTimeChanged | undefined>();
  const [isAnswerOpen, setIsAnswerOpen] = useState(false);
  // hooks
  const { isOn } = useModules(workspaceSlug);
  const { timer } = useTimer(workspaceSlug);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const count = picked.length;
  const kinds: TChangeKind[] = [
    ...(isOn("budgets") ? (["line"] as const) : []),
    "work_item",
    "billable",
    ...(canBill ? (["billed"] as const) : []),
  ];

  const run = async (request: () => Promise<TTimeChanged>, doneKey: "changed" | "deleted") => {
    setIsSaving(true);
    try {
      const saved = await request();
      setOpen(undefined);
      setAnswer(saved);
      setIsAnswerOpen(saved.left_out.length > 0);
      if (saved.changed || !saved.left_out.length)
        setToast({
          type: saved.over.length ? "warning" : "success",
          title: saved.changed
            ? t(`time_weeks.change.${doneKey}`, { count: saved.changed })
            : t("time_weeks.change.nothing"),
          message: saved.over
            .map(({ line_name, minutes }) =>
              t("time_weeks.change.over", { line: line_name, hours: formatDuration(minutes) })
            )
            .join(" "),
        });
      onClear();
      await reloadTime();
    } catch (error) {
      // The picks stay, so people can try again
      setToast({ type: "error", title: t("time_weeks.change.failed"), message: getTimeError(error) });
    } finally {
      setIsSaving(false);
    }
  };

  const handlePickAll = async () => {
    setIsPicking(true);
    try {
      await onPickAll?.();
    } catch (error) {
      setToast({ type: "error", title: t("time_weeks.change.pick_failed"), message: getTimeError(error) });
    } finally {
      setIsPicking(false);
    }
  };

  return (
    <>
      {count > 0 && (
        <section
          aria-label={t("time_weeks.change.label")}
          className={cn(
            "sticky bottom-4 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-subtle bg-surface-1 px-3 py-2 shadow-raised-200",
            // On a phone the timer floats in the corner below
            timer && "max-md:bottom-18"
          )}
        >
          <span role="status" className="text-body-xs-medium text-primary tabular-nums">
            {t("time_weeks.change.picked", { count })}
          </span>
          {onPickAll && (
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("time_weeks.change.pick_all", { count: total })}
              loading={isPicking}
              onClick={() => void handlePickAll()}
            />
          )}
          {total > MAX_CHANGED && count >= MAX_CHANGED && (
            <span className="text-caption-md-regular text-tertiary">
              {t("time_weeks.change.limit", { max: MAX_CHANGED })}
            </span>
          )}
          <span className="flex flex-wrap items-center gap-2 max-md:hidden">
            {kinds.map((kind) => (
              <Button
                key={kind}
                variant="secondary"
                size="md"
                stretch="auto"
                label={t(`time_weeks.change.${kind}`)}
                disabled={isSaving}
                onClick={() => setOpen(kind)}
              />
            ))}
            <Button
              variant="danger"
              size="md"
              stretch="auto"
              label={t("time.remove.action")}
              disabled={isSaving}
              onClick={() => setOpen("delete")}
            />
          </span>
          <span className="ml-auto flex items-center gap-2">
            <span className="md:hidden">
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("time_weeks.change.action")}
                      disabled={isSaving}
                    />
                  }
                />
                <MenuContent side="top" align="end">
                  {kinds.map((kind) => (
                    <MenuItem
                      key={kind}
                      icon={<Icon icon={ICONS[kind]} />}
                      label={t(`time_weeks.change.${kind}`)}
                      onClick={() => setOpen(kind)}
                    />
                  ))}
                  <MenuItem
                    variant="danger"
                    icon={<Icon icon={DeleteOutline} />}
                    label={t("time.remove.action")}
                    onClick={() => setOpen("delete")}
                  />
                </MenuContent>
              </Menu>
            </span>
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("client_portal.common.clear")}
              disabled={isSaving}
              onClick={onClear}
            />
          </span>
        </section>
      )}
      <ChangeTimeDialog
        workspaceSlug={workspaceSlug}
        kind={open === "delete" ? undefined : open}
        projectIds={projectIds}
        day={day}
        count={count}
        isSaving={isSaving}
        onClose={() => setOpen(undefined)}
        onSave={(changes) => void run(() => timeWeeksService.changeMany(workspaceSlug, picked, changes), "changed")}
      />
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("time_weeks.change.delete_title", { count })}
        content={t("time_weeks.change.delete_description")}
        primaryButtonText={{ loading: t("time.remove.action"), default: t("time.remove.action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isSaving}
        handleClose={() => setOpen(undefined)}
        handleSubmit={() => run(() => timeWeeksService.deleteMany(workspaceSlug, picked), "deleted")}
      />
      <LeftOutDialog
        changed={answer?.changed ?? 0}
        rows={answer?.left_out ?? []}
        isOpen={isAnswerOpen}
        onClose={() => setIsAnswerOpen(false)}
      />
    </>
  );
}
