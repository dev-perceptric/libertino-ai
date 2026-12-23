/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
import { getFileURL, renderFormattedDate } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { EntryActions } from "./entry-actions";
import { showTimeError, useAmounts, useDuration } from "./helper";
import { numberColumn } from "./report-table";
import { isUsedUp } from "./used-up";

const timeTrackingService = new TimeTrackingService();

type Props = {
  workspaceSlug: string;
  entries: TTimeEntry[];
  getClientName: (id: string | null) => string | null;
  /** On the page of a budget, everything is for the same client. */
  isInBudget?: boolean;
  /** None of it is on a budget, so there's no line to show. */
  isUnplaced?: boolean;
  /** Adds a checkbox to each row */
  selection?: { selected: string[]; onChange: (ids: string[]) => void };
};

export function TimeEntriesTable(props: Props) {
  const { workspaceSlug, entries, getClientName, isInBudget, isUnplaced, selection } = props;
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatAmounts = useAmounts();
  // derived values
  const showsWorth = entries.some((entry) => entry.worth !== undefined);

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
                checked={selection.selected.length === entries.length}
                indeterminate={selection.selected.length > 0 && selection.selected.length < entries.length}
                onCheckedChange={(checked) => selection.onChange(checked ? entries.map(({ id }) => id) : [])}
              />
            ),
            tdRender: ({ id, work_item }: TTimeEntry) => (
              <Checkbox
                aria-label={t("budgets.time.select", { name: work_item || t("budgets.time.hidden") })}
                checked={selection.selected.includes(id)}
                onCheckedChange={(checked) =>
                  selection.onChange(
                    checked ? [...selection.selected, id] : selection.selected.filter((other) => other !== id)
                  )
                }
              />
            ),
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
          <span className="max-w-40 truncate">{entry.user_name}</span>
        </span>
      ),
    },
    {
      key: "work",
      content: t("time.report.entry"),
      tdRender: (entry) => (
        <span className="flex max-w-96 min-w-48 flex-col">
          {entry.issue_id ? (
            <Link
              href={`/${workspaceSlug}/browse/${entry.work_item.split(" ")[0]}/`}
              className="truncate text-body-xs-medium text-primary hover:underline"
            >
              {entry.work_item}
            </Link>
          ) : entry.is_hidden ? (
            <span className="truncate text-body-xs-regular text-tertiary">{t("budgets.time.hidden")}</span>
          ) : (
            <span className="truncate text-body-xs-medium text-tertiary" title={t("time.deleted_work_item")}>
              {entry.work_item}
            </span>
          )}
          {entry.note && <span className="truncate text-caption-md-regular text-tertiary">{entry.note}</span>}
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
          <Checkbox
            aria-label={`${t("time.billable")}: ${entry.work_item || t("budgets.time.hidden")}, ${formatDuration(entry.minutes)}`}
            checked={entry.is_billable}
            disabled={!entry.can_edit}
            onCheckedChange={(checked) => void setBillable(entry, checked)}
          />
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
      </span>
    )),
    ...(showsWorth
      ? [
          numberColumn<TTimeEntry>("worth", t("time.report.worth"), (entry) =>
            entry.worth ? formatAmounts([entry.worth]) || "–" : "–"
          ),
        ]
      : []),
    {
      key: "actions",
      content: "",
      tdRender: (entry) => (
        <span className="flex justify-end">
          <EntryActions workspaceSlug={workspaceSlug} entry={entry} clientName={getClientName(entry.client_id)} />
        </span>
      ),
    },
  ];

  return <DataTable<TTimeEntry> columns={columns} data={entries} keyExtractor={(entry) => entry.id} />;
}
