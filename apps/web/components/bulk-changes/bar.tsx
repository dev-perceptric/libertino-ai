/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CalendarOutline, CloseOutline, EditOutline, MovePageOutline } from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useIssues } from "@/hooks/store/use-issues";
import { useMultipleSelectStore } from "@/hooks/store/use-multiple-select-store";
import { useUserPermissions } from "@/hooks/store/user";
import { isBulkChangeBusy, useBulkChange } from "@/hooks/use-bulk-change";
import { useIssueStoreType } from "@/hooks/use-issue-layout-store";
import { useMatchingWorkItems, useRefreshWorkItems } from "@/hooks/use-refresh-work-items";
// store
import { MAX_BULK_ITEMS } from "@/store/multiple_select.store";
// local imports
import { ChangeDialog } from "./change-dialog";
import { focusList, focusStatus } from "./focus";
import { MoveDatesDialog } from "./move-dates-dialog";
import { ToProjectDialog } from "./to-project-dialog";

const ACTIONS = ["change", "move_dates", "to_project"] as const;
type TAction = (typeof ACTIONS)[number];
type TOpenDialog = { action: TAction; issueIds: string[]; projectIds: string[]; isOpen: boolean };

const DIALOGS = { change: ChangeDialog, move_dates: MoveDatesDialog, to_project: ToProjectDialog } as const;
const ICONS = { change: EditOutline, move_dates: CalendarOutline, to_project: MovePageOutline } as const;

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** Escape belongs to these first. */
const OWN_ESCAPE =
  "[role='dialog'], [role='menu'], [role='listbox'], input:not([type='checkbox']), textarea, [contenteditable]";

/** What's selected in a list, and what to do with it. Belongs once below every list. */
export const BulkChangeBar = observer(function BulkChangeBar() {
  // states
  // Keeps what was selected when it opened, also while it fades out
  const [dialog, setDialog] = useState<TOpenDialog | undefined>();
  const [isLoadingAll, setIsLoadingAll] = useState(false);
  // How many there were to select last time, without what the person can't change
  const [selectable, setSelectable] = useState(Infinity);
  // refs
  const isDone = useRef(false);
  // router
  const params = useParams();
  const workspaceSlug = params.workspaceSlug?.toString() ?? "";
  // store hooks
  const storeType = useIssueStoreType();
  const {
    issues: { getGroupIssueCount },
    issueMap,
  } = useIssues(storeType);
  const { selectedEntityIds, selectEntities, clearSelection } = useMultipleSelectStore();
  const { peekIssue } = useIssueDetail();
  const { allowPermissions } = useUserPermissions();
  // hooks
  const { t } = useTranslation();
  const { change } = useBulkChange(workspaceSlug);
  const refresh = useRefreshWorkItems(storeType);
  const loadMatching = useMatchingWorkItems(storeType);
  // derived values
  const listKey = [storeType, ...Object.values(params)].join("_");
  // Deleted work items are gone from the map
  const issueIds = selectedEntityIds.filter((id) => issueMap[id]);
  const projectIds = [...new Set(issueIds.map((id) => issueMap[id]?.project_id).filter((id): id is string => !!id))];
  const total = getGroupIssueCount(undefined, undefined, false) ?? 0;
  const canSelectMore = issueIds.length < Math.min(total, selectable, MAX_BULK_ITEMS);
  const settled = change && !isBulkChangeBusy(change) ? `${change.id}_${change.state}` : undefined;

  // Another list starts with nothing selected
  useEffect(
    () => () => {
      clearSelection();
      setSelectable(Infinity);
    },
    [clearSelection, listKey]
  );

  const handleSettled = async (): Promise<void> => {
    try {
      await refresh();
    } catch (error) {
      // The list only shows old values until it loads again
      console.error("The list couldn't be loaded again after a change", error);
    }
  };
  const handleEscape = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || e.defaultPrevented || dialog?.isOpen || peekIssue || !issueIds.length) return;
    if (e.target instanceof Element && e.target.closest(OWN_ESCAPE)) return;
    clearSelection();
  };
  const latest = useRef({ handleSettled, handleEscape });
  useEffect(() => {
    latest.current = { handleSettled, handleEscape };
  });

  const lastSettled = useRef(settled);
  useEffect(() => {
    if (settled && settled !== lastSettled.current) void latest.current.handleSettled();
    lastSettled.current = settled;
  }, [settled]);

  useEffect(() => {
    const listener = (e: KeyboardEvent): void => latest.current.handleEscape(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const handleSelectAll = async (): Promise<void> => {
    setIsLoadingAll(true);
    try {
      const matching = (await loadMatching()).filter(
        ({ project_id }) =>
          project_id && allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, project_id)
      );
      setSelectable(matching.length);
      if (!selectEntities(matching.map(({ id }) => ({ entityID: id, groupID: "" }))))
        setToast({
          type: "info",
          title: t("bulk_changes.select.limit_title"),
          message: t("bulk_changes.select.limit", { max: MAX_BULK_ITEMS }),
        });
    } catch (error) {
      showErrorToast(t("bulk_changes.bar.select_failed"), error, t("bulk_changes.common.check_connection"));
    }
    setIsLoadingAll(false);
  };

  const closeDialog = (): void => setDialog((current) => current && { ...current, isOpen: false });
  const OpenDialog = dialog && DIALOGS[dialog.action];

  return (
    <>
      {issueIds.length > 0 && (
        <section
          aria-label={t("bulk_changes.bar.label")}
          className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-subtle bg-surface-2 px-page-x py-2"
        >
          <div className="flex min-w-0 grow items-center gap-3 sm:grow-0">
            <span role="status" className="text-body-xs-medium text-primary tabular-nums">
              {t("bulk_changes.bar.selected", { count: issueIds.length })}
            </span>
            {canSelectMore && (
              <Button
                variant="ghost"
                size="md"
                stretch="auto"
                label={
                  total > MAX_BULK_ITEMS
                    ? t("bulk_changes.bar.select_first", { total: MAX_BULK_ITEMS })
                    : t("bulk_changes.bar.select_all", { total })
                }
                loading={isLoadingAll}
                onClick={() => void handleSelectAll()}
              />
            )}
          </div>
          <div className="order-last flex w-full flex-wrap items-center gap-2 sm:order-none sm:w-auto max-sm:[&_button>:has(svg)]:hidden">
            {ACTIONS.map((name) => (
              <Button
                key={name}
                variant="secondary"
                size="md"
                stretch="auto"
                icon={<Icon icon={ICONS[name]} />}
                label={t(`bulk_changes.bar.${name}`)}
                onClick={() => setDialog({ action: name, issueIds, projectIds, isOpen: true })}
              />
            ))}
          </div>
          {/* Next to the rest: the side panel of a cycle or module covers the far end */}
          <span className="ml-auto sm:ml-0">
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("bulk_changes.bar.clear")}
              icon={<Icon icon={CloseOutline} />}
              onClick={() => {
                clearSelection();
                focusList();
              }}
            />
          </span>
        </section>
      )}
      {OpenDialog && (
        <OpenDialog
          workspaceSlug={workspaceSlug}
          issueIds={dialog.issueIds}
          projectIds={dialog.projectIds}
          isOpen={dialog.isOpen}
          onClose={closeDialog}
          onDone={() => {
            isDone.current = true;
            closeDialog();
            clearSelection();
          }}
          onClosed={() => {
            // The button that opened it left together with the selection
            if (isDone.current) focusStatus();
            isDone.current = false;
          }}
        />
      )}
    </>
  );
});
