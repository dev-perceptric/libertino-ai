/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
import { cn, getFileURL, renderFormattedDate } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { ApprovalBadge } from "./approval-badge";
import { EntryActions } from "./entry-actions";
import { getEntryName, isUsedUp, showTimeError, useAmounts, useDuration } from "./helper";
import { numberColumn } from "./report-table";

const timeTrackingService = new TimeTrackingService();

type Props = {
  workspaceSlug: string;
  entries: TTimeEntry[];
  getClientName: (id: string | null) => string | null;
  /** On the page of a budget, everything is for the same client. */
  isInBudget?: boolean;
  /** None of it is on a budget, so there's no line to show. */
  isUnplaced?: boolean;
  /** Adds a checkbox to each row, or only to the ones someone can change. */
  selection?: { selected: string[]; onChange: (ids: string[]) => void; onlyEditable?: boolean };
  /** Hours need a yes in this workspace, so each row says how far it is. */
  asksApproval?: boolean;
  /** More to do with an entry, for people who can't change it themselves. */
  renderExtra?: (entry: TTimeEntry) => ReactNode;
};

export function TimeEntriesTable(props: Props) {
  const { workspaceSlug, entries, getClientName, isInBudget, isUnplaced, selection, asksApproval, renderExtra } = props;
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatAmounts = useAmounts();
  // derived values
  const showsWorth = entries.some((entry) => entry.worth !== undefined);
  const pickable = entries.filter((entry) => !selection?.onlyEditable || entry.can_edit).map(({ id }) => id);
  const pickedHere = pickable.filter((id) => selection?.selected.includes(id)).length;
  const getLabel = (entry: TTimeEntry) => {
    if (entry.is_hidden) return t("budgets.time.hidden");
    return getEntryName(entry) || t("time_weeks.entry.no_note");
  };

  const setBillable = async (entry: TTimeEntry, isBillable: boolean) => {
    try {
      await timeTrackingService.updateEntry(workspaceSlug, entry.id, { is_billable: isBillable });
    } catch (error) {
      // There's no room for the question here, and the form has it
      if (isUsedUp(error)) setToast({ type: "error", title: error.error, message: t("budget_limits.entry.open") });
      else showTimeError(t("time.form.not_saved"), error, t("client_portal.common.try_again"));
    }
    await reloadTime();
  };

  const columns: DataTableColumn<TTimeEntry>[] = [
    ...(selection
      ? [
          {
            key: "select",
            content: "",
            thRender: () => (
              <Checkbox
                aria-label={t("budgets.time.select_all")}
                checked={pickable.length > 0 && pickedHere === pickable.length}
                indeterminate={pickedHere > 0 && pickedHere < pickable.length}
                disabled={pickable.length === 0}
                onCheckedChange={(checked) =>
                  selection.onChange(checked ? [...new Set([...selection.selected, ...pickable])] : [])
                }
              />
            ),
            tdRender: (entry: TTimeEntry) =>
              pickable.includes(entry.id) ? (
                <span className="flex">
                  <Checkbox
                    aria-label={t("budgets.time.select", { name: getLabel(entry) })}
                    checked={selection.selected.includes(entry.id)}
                    onCheckedChange={(checked) =>
                      selection.onChange(
                        checked
                          ? [...selection.selected, entry.id]
                          : selection.selected.filter((other) => other !== entry.id)
                      )
                    }
                  />
                </span>
              ) : null,
          },
        ]
      : []),
    {
      key: "day",
      content: t("time.form.day"),
      tdRender: (entry) => (
        <span className="text-body-xs-regular whitespace-nowrap text-secondary">{renderFormattedDate(entry.date)}</span>
      ),
    },
    {
      key: "person",
      content: t("time.report.person"),
      tdRender: (entry) => (
        <span className="flex min-w-32 items-center gap-2 text-body-xs-regular text-primary">
          <Avatar
            alt={entry.user_name}
            fallback={entry.user_name[0]?.toUpperCase()}
            src={getFileURL(entry.user_avatar ?? "")}
            size="xs"
          />
          <span className="flex max-w-40 flex-col">
            <span className="truncate">{entry.user_name}</span>
            {entry.added_by && (
              <span className="truncate text-caption-md-regular text-tertiary">
                {t("time_weeks.entry.added_by", { name: entry.added_by })}
              </span>
            )}
          </span>
        </span>
      ),
    },
    {
      key: "work",
      content: t("time.report.entry"),
      tdRender: (entry) => (
        <span className="flex max-w-56 min-w-40 flex-col 2xl:max-w-96">
          {entry.issue_id ? (
            <Link
              href={`/${workspaceSlug}/browse/${entry.work_item.split(" ")[0]}/`}
              className="truncate text-body-xs-medium text-primary hover:underline"
            >
              {entry.work_item}
            </Link>
          ) : entry.is_hidden ? (
            <span className="truncate text-body-xs-regular text-tertiary">{t("budgets.time.hidden")}</span>
          ) : entry.work_item ? (
            <span className="truncate text-body-xs-medium text-tertiary" title={t("time.deleted_work_item")}>
              {entry.work_item}
            </span>
          ) : (
            <span
              className={cn(
                "truncate",
                entry.note ? "text-body-xs-medium text-primary" : "text-body-xs-regular text-tertiary"
              )}
            >
              {entry.note || t("time_weeks.entry.no_note")}
            </span>
          )}
          {entry.note && entry.work_item && (
            <span className="truncate text-caption-md-regular text-tertiary">{entry.note}</span>
          )}
        </span>
      ),
    },
    ...(isInBudget || isUnplaced
      ? []
      : [
          {
            key: "client",
            content: t("time.report.client"),
            tdRender: ({ client_id, budget_id, budget_name, line_name }: TTimeEntry) => (
              <span className="flex max-w-56 flex-col">
                <span className="truncate text-body-xs-regular text-secondary">{getClientName(client_id) ?? "–"}</span>
                {budget_id && (
                  <Link
                    href={`/${workspaceSlug}/budgets/${budget_id}/`}
                    title={`${line_name} · ${budget_name}`}
                    className="truncate text-caption-md-regular text-tertiary hover:underline"
                  >
                    {line_name} · {budget_name}
                  </Link>
                )}
              </span>
            ),
          },
        ]),
    ...(isInBudget
      ? [
          {
            key: "line",
            content: t("budgets.entry.line"),
            tdRender: ({ line_name }: TTimeEntry) => (
              <span className="block max-w-48 truncate text-body-xs-regular text-secondary">{line_name ?? "–"}</span>
            ),
          },
        ]
      : []),
    {
      key: "billable",
      content: t("time.billable"),
      tdRender: (entry) =>
        entry.client_id ? (
          <span className="flex">
            <Checkbox
              aria-label={`${t("time.billable")}: ${getLabel(entry)}, ${formatDuration(entry.minutes)}`}
              checked={entry.is_billable}
              disabled={!entry.can_edit || entry.locked !== null}
              onCheckedChange={(checked) => void setBillable(entry, checked)}
            />
          </span>
        ) : (
          <span className="text-body-xs-regular text-tertiary">–</span>
        ),
    },
    numberColumn("hours", t("time.report.hours"), (entry) => (
      <span className="flex flex-col items-end whitespace-nowrap">
        <span className="font-medium text-primary">{formatDuration(entry.minutes)}</span>
        {entry.client_id && entry.is_billable && entry.billed_minutes !== entry.minutes && (
          <span className="text-caption-md-regular text-tertiary">
            {t("budgets.entry.billed_of", { billed: formatDuration(entry.billed_minutes) })}
          </span>
        )}
        {asksApproval && <ApprovalBadge approval={entry.approval} />}
      </span>
    )),
    ...(showsWorth
      ? [
          numberColumn<TTimeEntry>("worth", t("time.report.worth"), (entry) => {
            if (asksApproval && entry.approval !== "approved" && entry.billed_minutes > 0)
              return <span className="whitespace-nowrap text-tertiary">{t("time_weeks.entry.after_approval")}</span>;
            return entry.worth ? formatAmounts([entry.worth]) || "–" : "–";
          }),
        ]
      : []),
    {
      key: "actions",
      content: "",
      pinned: "end",
      tdRender: (entry) => (
        <span className="flex justify-end">
          <EntryActions workspaceSlug={workspaceSlug} entry={entry} clientName={getClientName(entry.client_id)} />
          {renderExtra?.(entry)}
        </span>
      ),
    },
  ];

  return <DataTable<TTimeEntry> columns={columns} data={entries} keyExtractor={(entry) => entry.id} />;
}
