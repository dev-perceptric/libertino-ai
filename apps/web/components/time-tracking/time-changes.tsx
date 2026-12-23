/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ChevronDownOutline, ChevronRightOutline, CloseOutline } from "@makeplane/propel/icons";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TTimeChange, TTimeChangeEntry } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useDates } from "@/components/project-overview/helper";
// hooks
import { useTimeChange, useTimeChanges } from "@/hooks/use-time-weeks";
// local imports
import { useDuration } from "./helper";

const PAGE = 20;

/** What someone did, such as "Moved 500 entries to Design". */
const useChangeText = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();

  return ({ what, count, values }: TTimeChange): string => {
    if (what === "deleted") return t("time_weeks.changes.deleted", { count });
    if ("line" in values)
      return values.line
        ? t("time_weeks.changes.to_line", { count, line: values.line.name })
        : t("time_weeks.changes.off_line", { count });
    if ("work_item" in values)
      return values.work_item
        ? t("time_weeks.changes.to_work_item", { count, name: values.work_item.name })
        : t("time_weeks.changes.off_work_item", { count });
    if (values.billable_minutes === "worked") return t("time_weeks.changes.billed_as_worked", { count });
    if (values.billable_minutes !== undefined)
      return t("time_weeks.changes.billed", { count, hours: formatDuration(values.billable_minutes) });
    return t(values.is_billable ? "time_weeks.changes.billable" : "time_weeks.changes.not_billable", { count });
  };
};

/** What an entry was before, such as "Was on Design". */
function Before(props: { before: TTimeChangeEntry["before"] }) {
  const { before } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const facts = [
    before.minutes !== undefined && formatDuration(before.minutes),
    before.line !== undefined && (before.line?.name ?? t("time_weeks.change.no_line")),
    before.work_item !== undefined && (before.work_item || t("time_weeks.work.no_item")),
    before.is_billable !== undefined && t(before.is_billable ? "time.billable" : "time.not_billed"),
    before.billable_minutes !== undefined &&
      t("budgets.entry.billed_of", { billed: formatDuration(before.billable_minutes) }),
  ].filter((fact): fact is string => typeof fact === "string");

  if (facts.length === 0) return null;
  return <span className="text-tertiary">{t("time_weeks.changes.was", { before: facts.join(", ") })}</span>;
}

function ChangedEntries(props: { workspaceSlug: string; changeId: string }) {
  const { workspaceSlug, changeId } = props;
  // hooks
  const { data, error, mutate } = useTimeChange(workspaceSlug, changeId);
  const { formatDate } = useDates();
  const { t } = useTranslation();

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  return (
    <ul className="flex flex-col gap-2 border-l border-subtle pl-3">
      {data.entries.map((entry) => (
        <li key={entry.id} className="flex flex-col text-caption-md-regular">
          <span className="text-body-xs-regular break-words text-primary">
            {entry.work_item || t("time_weeks.entry.no_note")}
          </span>
          <span className="text-tertiary">
            {entry.user_name}, {formatDate(entry.date)}
          </span>
          <Before before={entry.before} />
        </li>
      ))}
    </ul>
  );
}

function ChangeRow(props: { workspaceSlug: string; change: TTimeChange }) {
  const { workspaceSlug, change } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const getText = useChangeText();
  const { formatAgo } = useDates();
  const { t } = useTranslation();

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0">
      <button
        type="button"
        aria-expanded={isOpen}
        className="flex w-full cursor-pointer items-start gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
        onClick={() => setIsOpen(!isOpen)}
      >
        <span className="mt-0.5 shrink-0 text-tertiary">
          <Icon icon={isOpen ? ChevronDownOutline : ChevronRightOutline} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-body-xs-medium break-words text-primary">{getText(change)}</span>
          <span className="text-caption-md-regular text-tertiary">
            {change.by?.name ?? t("record_activity.someone")}, {formatAgo(change.at)}
          </span>
        </span>
      </button>
      {isOpen && <ChangedEntries workspaceSlug={workspaceSlug} changeId={change.id} />}
    </li>
  );
}

function ChangeList(props: { workspaceSlug: string }): ReactNode {
  const { workspaceSlug } = props;
  // states
  const [count, setCount] = useState(PAGE);
  // hooks
  const { data, error, isValidating, mutate } = useTimeChanges(workspaceSlug, count, true);
  const { t } = useTranslation();

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  if (data.results.length === 0)
    return (
      <EmptyStateDetailed
        align="center"
        assetKey="worklog"
        title={t("time_weeks.changes.empty_title")}
        description={t("time_weeks.changes.empty_description")}
      />
    );
  return (
    <div className="flex flex-col items-start gap-3">
      <ul className="flex w-full flex-col divide-y divide-subtle">
        {data.results.map((change) => (
          <ChangeRow key={change.id} workspaceSlug={workspaceSlug} change={change} />
        ))}
      </ul>
      {data.total > data.results.length && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time.report.show_more")}
          loading={isValidating}
          onClick={() => setCount(count + PAGE)}
        />
      )}
    </div>
  );
}

/** What was changed or deleted at once: by whom, when, and what each entry was before. */
export function TimeChanges(props: { workspaceSlug: string; isOpen: boolean; onClose: () => void }) {
  const { workspaceSlug, isOpen, onClose } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <Drawer open={isOpen} swipeDirection="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerPanel variant="overlay" side="end" size="sm" backdrop>
        <DrawerHeader>
          <DrawerTitle>{t("time_weeks.changes.title")}</DrawerTitle>
          <DrawerHeaderActions side="end">
            <DrawerClose
              render={
                <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
              }
            />
          </DrawerHeaderActions>
        </DrawerHeader>
        <DrawerBody tabIndex={0}>{isOpen && <ChangeList workspaceSlug={workspaceSlug} />}</DrawerBody>
      </DrawerPanel>
    </Drawer>
  );
}
