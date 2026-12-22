/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Checkbox } from "@makeplane/propel/components/checkbox";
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
import { showTimeError, useDuration } from "./helper";
import { numberColumn } from "./report-table";

const timeTrackingService = new TimeTrackingService();

type Props = {
  workspaceSlug: string;
  entries: TTimeEntry[];
  getClientName: (id: string | null) => string | null;
};

export function TimeEntriesTable(props: Props) {
  const { workspaceSlug, entries, getClientName } = props;
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();

  const setBillable = async (entry: TTimeEntry, isBillable: boolean) => {
    try {
      await timeTrackingService.updateEntry(workspaceSlug, entry.id, { is_billable: isBillable });
    } catch (error) {
      showTimeError(t("time.form.not_saved"), error, t("client_portal.common.try_again"));
    }
    await reloadTime();
  };

  const columns: DataTableColumn<TTimeEntry>[] = [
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
          ) : (
            <span className="truncate text-body-xs-medium text-tertiary" title={t("time.deleted_work_item")}>
              {entry.work_item}
            </span>
          )}
          {entry.note && <span className="truncate text-caption-md-regular text-tertiary">{entry.note}</span>}
        </span>
      ),
    },
    {
      key: "client",
      content: t("time.report.client"),
      tdRender: (entry) => (
        <span className="block max-w-48 truncate text-body-xs-regular text-secondary">
          {getClientName(entry.client_id) ?? "–"}
        </span>
      ),
    },
    {
      key: "billable",
      content: t("time.billable"),
      tdRender: (entry) =>
        entry.client_id ? (
          <Checkbox
            aria-label={`${t("time.billable")}: ${entry.work_item}, ${formatDuration(entry.minutes)}`}
            checked={entry.is_billable}
            disabled={!entry.can_edit}
            onCheckedChange={(checked) => void setBillable(entry, checked)}
          />
        ) : (
          <span className="text-body-xs-regular text-tertiary">–</span>
        ),
    },
    numberColumn("hours", t("time.report.hours"), (entry) => (
      <span className="font-medium text-primary">{formatDuration(entry.minutes)}</span>
    )),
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
