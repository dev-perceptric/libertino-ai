/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  DeleteOutline,
  DownloadOutline,
  EditOutline,
  MoreHorizontalOutline,
  PauseOutline,
  PlayOutline,
  StopOutline,
} from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRepeatRule } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
import { useProject } from "@/hooks/store/use-project";
import { useProjectRules } from "@/hooks/use-repeating-work";
// local imports
import { useRuleTexts } from "./describe-rule";
import { exportRules } from "./export-rules";
import { repeatDialog } from "./opener";
import { StopDialog } from "./stop-dialog";
import { useRuleActions } from "./use-rule-actions";

type RowProps = {
  workspaceSlug: string;
  projectId: string;
  projectKey: string;
  rule: TRepeatRule;
  /** Asks first. */
  onStop: () => void;
  onRemoved: () => void;
};

const RuleRow = observer(function RuleRow(props: RowProps) {
  const { workspaceSlug, projectId, projectKey, rule, onStop, onRemoved } = props;
  // store hooks
  const { getProjectById } = useProject();
  // hooks
  const { t } = useTranslation();
  const { describe, formatDay, getStatus } = useRuleTexts();
  const { isBusy, setPaused, stop } = useRuleActions(workspaceSlug, projectId);
  // derived values
  const { work_item: workItem, last, name, state } = rule;
  const isPaused = state === "paused";
  const getHref = (sequenceId: number): string => `/${workspaceSlug}/browse/${projectKey}-${sequenceId}/`;

  return (
    <li className="flex items-center gap-3 py-2.5 pr-2 pl-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {workItem ? (
          <Link href={getHref(workItem.sequence_id)} className="flex min-w-0 items-baseline gap-2.5 hover:underline">
            <span className="shrink-0 text-caption-md-regular text-tertiary">
              {projectKey}-{workItem.sequence_id}
            </span>
            <span className="truncate text-body-xs-medium text-primary">{name}</span>
          </Link>
        ) : (
          name && <span className="truncate text-body-xs-medium text-primary">{name}</span>
        )}
        <p className="flex flex-wrap gap-x-3 text-caption-md-regular text-tertiary">
          <span className="text-secondary">{describe(rule)}</span>
          <span>{getStatus(rule)}</span>
          {last && (
            <Link href={getHref(last.sequence_id)} className="hover:underline">
              {t("repeating_work.state.last", { date: formatDay(last.date) })}
            </Link>
          )}
        </p>
      </div>
      {!getProjectById(projectId)?.archived_at && (
        <Menu>
          <MenuTrigger
            render={
              <IconButton
                variant="ghost"
                size="md"
                aria-label={t("repeating_work.action.menu", { name })}
                icon={<Icon icon={MoreHorizontalOutline} />}
                loading={isBusy}
              />
            }
          />
          <MenuContent side="bottom" align="end">
            {workItem ? (
              <>
                <MenuItem
                  icon={<Icon icon={EditOutline} />}
                  label={t("repeating_work.action.change")}
                  onClick={() => repeatDialog.open({ projectId, issueId: workItem.id, name })}
                />
                {state !== "ended" && (
                  <MenuItem
                    icon={<Icon icon={isPaused ? PlayOutline : PauseOutline} />}
                    label={t(isPaused ? "repeating_work.action.resume" : "repeating_work.action.pause")}
                    onClick={() => void setPaused(rule, !isPaused)}
                  />
                )}
                <MenuSeparator />
                <MenuItem
                  variant="danger"
                  icon={<Icon icon={StopOutline} />}
                  label={t("repeating_work.action.stop")}
                  onClick={onStop}
                />
              </>
            ) : (
              <MenuItem
                variant="danger"
                icon={<Icon icon={DeleteOutline} />}
                label={t("repeating_work.action.remove")}
                onClick={() => void stop(rule).then((isGone) => isGone && onRemoved())}
              />
            )}
          </MenuContent>
        </Menu>
      )}
    </li>
  );
});

/** What repeats in a project, with the next date and the last one it made. */
export const RuleList = observer(function RuleList(props: { workspaceSlug: string; projectId: string }) {
  const { workspaceSlug, projectId } = props;
  // refs
  const rootRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // How many were there when someone asked for more
  const shownBeforeRef = useRef<number | undefined>(undefined);
  // states
  const [isDownloading, setIsDownloading] = useState(false);
  const [toStop, setToStop] = useState<TRepeatRule | undefined>();
  const [isStopOpen, setIsStopOpen] = useState(false);
  // store hooks
  const { getProjectIdentifierById } = useProject();
  // hooks
  const { t } = useTranslation();
  const { describe } = useRuleTexts();
  const { data, error, mutate, isValidating, showMore } = useProjectRules(workspaceSlug, projectId);
  const { isBusy, stop } = useRuleActions(workspaceSlug, projectId);
  // derived values
  const projectKey = getProjectIdentifierById(projectId) ?? "";
  const shown = data?.results.length ?? 0;

  // "Show more" can go away with the last rows, so reading goes on in the first new one
  useEffect(() => {
    const before = shownBeforeRef.current;
    if (before === undefined || shown <= before) return;
    shownBeforeRef.current = undefined;
    listRef.current?.children[before]?.querySelector<HTMLElement>("a, button")?.focus();
  }, [shown]);

  /** A row went away with its menu, so the one that takes its place goes on, or the title. */
  const focusRow = (position: number): void =>
    keepFocus(() => {
      const rows = listRef.current?.children ?? [];
      const row = rows[Math.min(position, rows.length - 1)];
      return row?.querySelector<HTMLElement>("a, button") ?? rootRef.current?.querySelector("h2");
    });

  const handleStop = async (rule: TRepeatRule): Promise<void> => {
    const position = data?.results.findIndex(({ id }) => id === rule.id) ?? 0;
    if (await stop(rule)) focusRow(position);
  };

  const handleDownload = async (): Promise<void> => {
    setIsDownloading(true);
    try {
      await exportRules(workspaceSlug, projectId, projectKey, [
        { label: t("repeating_work.list.csv.name"), value: ({ name }) => name },
        {
          label: t("repeating_work.list.csv.key"),
          value: ({ work_item: workItem }) => (workItem ? `${projectKey}-${workItem.sequence_id}` : ""),
        },
        { label: t("repeating_work.list.csv.rule"), value: describe },
        {
          label: t("repeating_work.list.csv.next"),
          // What stands still keeps its old date, but nothing happens on it
          value: ({ next_date: nextDate, state }) => (state === "running" && nextDate) || "",
        },
        { label: t("repeating_work.list.csv.last"), value: ({ last }) => last?.date ?? "" },
        { label: t("repeating_work.list.csv.state"), value: ({ state }) => t(`repeating_work.list.csv.${state}`) },
      ]);
    } catch (downloadError) {
      showErrorToast(t("repeating_work.action.failed"), downloadError, t("client_portal.common.try_again"));
    } finally {
      setIsDownloading(false);
    }
  };

  const getContent = () => {
    if (data?.results.length)
      return (
        <ul ref={listRef} className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
          {data.results.map((rule, index) => (
            <RuleRow
              key={rule.id}
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              projectKey={projectKey}
              rule={rule}
              onStop={() => {
                setToStop(rule);
                setIsStopOpen(true);
              }}
              onRemoved={() => focusRow(index)}
            />
          ))}
        </ul>
      );
    if (data)
      return (
        <p className="rounded-lg border border-subtle px-4 py-3.5 text-body-xs-regular text-tertiary">
          {t("repeating_work.list.empty")}
        </p>
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <section ref={rootRef} className="flex flex-col gap-3">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 tabIndex={-1} className="text-body-sm-semibold text-primary outline-none">
          {t("repeating_work.title")}
        </h2>
        {Boolean(data?.results.length) && (
          <Button
            variant="ghost"
            size="sm"
            stretch="auto"
            icon={<Icon icon={DownloadOutline} />}
            label={t("repeating_work.list.download")}
            loading={isDownloading}
            onClick={() => void handleDownload()}
          />
        )}
      </div>
      {getContent()}
      {data && data.results.length < data.total && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("repeating_work.list.more")}
            loading={isValidating}
            onClick={() => {
              shownBeforeRef.current = shown;
              showMore();
            }}
          />
        </span>
      )}
      <StopDialog
        name={toStop?.name ?? ""}
        isOpen={isStopOpen}
        isSubmitting={isBusy}
        onClose={() => setIsStopOpen(false)}
        onStop={async () => {
          if (toStop) await handleStop(toStop);
          setIsStopOpen(false);
        }}
      />
    </section>
  );
});
