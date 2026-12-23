/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { CopyOutline, DeleteOutline, MoreHorizontalOutline, NewTabArrowOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TReport, TReportSharing } from "@plane/types";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { useDates } from "@/components/project-overview/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { getReportUrl, NOTHING, useWeekday } from "./helper";
import { DeleteReportDialog, useCopyReport } from "./report-actions";

type TRowProps = { workspaceSlug: string; report: TReport };

function ReportMenu(props: TRowProps) {
  const { workspaceSlug, report } = props;
  // states
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const router = useAppRouter();
  const { t } = useTranslation();
  const copyReport = useCopyReport(workspaceSlug);

  const handleCopy = async () => {
    const copy = await copyReport(report);
    if (copy) router.push(getReportUrl(workspaceSlug, copy.id));
  };

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("reports.list.more", { name: report.name })}
              icon={<Icon icon={MoreHorizontalOutline} />}
            />
          }
        />
        <MenuContent side="bottom" align="end">
          <MenuItem
            icon={<Icon icon={NewTabArrowOutline} />}
            label={t("reports.list.open")}
            onClick={() => router.push(getReportUrl(workspaceSlug, report.id))}
          />
          <MenuItem
            icon={<Icon icon={CopyOutline} />}
            label={t("reports.list.copy")}
            onClick={() => void handleCopy()}
          />
          {report.can_edit && (
            <MenuItem
              variant="danger"
              icon={<Icon icon={DeleteOutline} />}
              label={t("reports.delete.action")}
              onClick={() => setIsDeleting(true)}
            />
          )}
        </MenuContent>
      </Menu>
      <DeleteReportDialog
        workspaceSlug={workspaceSlug}
        report={report}
        isOpen={isDeleting}
        onClose={() => setIsDeleting(false)}
      />
    </>
  );
}

function ReportName(props: TRowProps) {
  const { workspaceSlug, report } = props;

  return (
    // A table grows with a long name, and then the other columns leave the screen
    <span className="flex max-w-80 min-w-0 flex-col">
      <Link
        href={getReportUrl(workspaceSlug, report.id)}
        className="truncate rounded-xs text-body-sm-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
        title={report.name}
      >
        {report.name}
      </Link>
      {report.text && (
        <span className="truncate text-body-xs-regular text-tertiary" title={report.text}>
          {report.text}
        </span>
      )}
    </span>
  );
}

/** What a report is about, who gets it and when it was opened, in words. */
const useReportText = () => {
  const { t } = useTranslation();
  const { getProjectById } = useProject();
  const { formatAgo } = useDates();
  const getWeekday = useWeekday();

  return {
    getAbout: ({ source, project_id }: TReport) => {
      const project = project_id ? getProjectById(project_id)?.name : undefined;
      return [t(`reports.source.${source}`), ...(project ? [project] : [])].join(" · ");
    },
    getShared: ({ sharing, people }: TReport) => {
      const texts: Record<TReportSharing, string> = {
        private: t("reports.shared.private"),
        people: people ? t("reports.shared.people", { count: people.length }) : t("reports.shared.some"),
        team: t("reports.shared.team"),
      };
      return texts[sharing];
    },
    getSent: ({ schedule }: TReport) => {
      if (!schedule) return NOTHING;
      if (schedule.state !== "on") return t(`reports.sent.${schedule.state}`);
      return t(`reports.sent.${schedule.every}`, {
        day: schedule.every === "week" ? getWeekday(schedule.weekday) : schedule.day,
      });
    },
    getOpened: ({ last_opened_at }: TReport) => (last_opened_at ? formatAgo(last_opened_at) : t("reports.list.never")),
  };
};

/** The reports as a table, and as cards on a phone. */
export const ReportList = observer(function ReportList(props: { workspaceSlug: string; reports: TReport[] }) {
  const { workspaceSlug, reports } = props;
  // hooks
  const { t } = useTranslation();
  const { getAbout, getShared, getSent, getOpened } = useReportText();

  const columns: DataTableColumn<TReport>[] = [
    {
      key: "name",
      content: t("reports.list.name"),
      tdRender: (report) => <ReportName workspaceSlug={workspaceSlug} report={report} />,
    },
    { key: "about", content: t("reports.list.about"), tdRender: getAbout },
    { key: "made_by", content: t("reports.list.made_by"), tdRender: ({ owner_name }) => owner_name || NOTHING },
    { key: "shared", content: t("reports.list.shared_with"), tdRender: getShared },
    { key: "sent", content: t("reports.list.sent"), tdRender: getSent },
    { key: "opened", content: t("reports.list.last_opened"), tdRender: getOpened },
    {
      key: "menu",
      content: "",
      thRender: () => <span className="sr-only">{t("reports.list.actions")}</span>,
      tdRender: (report) => <ReportMenu workspaceSlug={workspaceSlug} report={report} />,
    },
  ];

  return (
    <>
      <div className="max-md:hidden">
        <DataTable columns={columns} data={reports} keyExtractor={({ id }) => id} />
      </div>
      <ul className="flex flex-col gap-3 md:hidden">
        {reports.map((report) => (
          <li
            key={report.id}
            className="flex items-start justify-between gap-2 rounded-lg border border-subtle bg-surface-1 p-4"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <ReportName workspaceSlug={workspaceSlug} report={report} />
              <span className="text-body-xs-regular text-secondary">{getAbout(report)}</span>
              <span className="text-body-xs-regular text-tertiary">
                {report.last_opened_at
                  ? t("reports.list.last_opened_ago", { time: getOpened(report) })
                  : t("reports.list.never_opened")}
              </span>
            </span>
            <span className="-mt-1 -mr-1.5 shrink-0">
              <ReportMenu workspaceSlug={workspaceSlug} report={report} />
            </span>
          </li>
        ))}
      </ul>
    </>
  );
});
