/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { DownloadOutline, HistoryOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { StatTile, StatTiles } from "@/components/common/stat-tiles";
// hooks
import { useModules } from "@/hooks/use-modules";
import { useTimeEntries, useTimeReport } from "@/hooks/use-time-tracking";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { ChangeBar, MAX_CHANGED } from "./change-bar";
import { TimeEntriesTable } from "./entries-table";
import { exportTime } from "./export-time";
import { getEntryName, getIntlLocale, showTimeError, sumAmounts, today, useAmounts, useDuration } from "./helper";
import { MoreEntries } from "./more-entries";
import type { TTimeGroup } from "./report-table";
import { sumMinutes, TimeReportTable } from "./report-table";
import { TimeChanges } from "./time-changes";
import type { TTimePeriod } from "./use-period";
import { TIME_PERIODS, usePeriodDays } from "./use-period";

const timeWeeksService = new TimeWeeksService();

const PAGE = 50;
const ALL_CLIENTS = "all";
const NO_CLIENT = "none";
const GROUPS: TTimeGroup[] = ["client", "person", "project"];

type Props = { workspaceSlug: string; onLog: () => void };

/** Where the team's hours go: per client, person or project, with what they're worth for people who see amounts. */
export const EveryoneTime = observer(function EveryoneTime(props: Props) {
  const { workspaceSlug, onLog } = props;
  // states
  const [period, setPeriod] = useState<TTimePeriod>("this_month");
  const [client, setClient] = useState(ALL_CLIENTS);
  const [groupBy, setGroupBy] = useState<TTimeGroup>("client");
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<string[]>([]);
  // How many there are to pick. Unknown until someone picks them all
  const [pickable, setPickable] = useState<number | undefined>();
  const [isChangesOpen, setIsChangesOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  // hooks
  const { start, end, isMonth } = usePeriodDays(period);
  const filters = { start, end, today: today(), ...(client === ALL_CLIENTS ? {} : { client }) };
  const { data: report, error, mutate } = useTimeReport(workspaceSlug, { start, end, today: today() });
  const entries = useTimeEntries(workspaceSlug, { ...filters, limit });
  const list = entries.data;
  const { t, currentLocale } = useTranslation();
  const intlLocale = getIntlLocale(currentLocale);
  const formatDuration = useDuration();
  const formatAmounts = useAmounts();
  const { isOn } = useModules(workspaceSlug);
  // derived values
  const rows = (report?.rows ?? []).filter((row) => client === ALL_CLIENTS || (row.client_id ?? NO_CLIENT) === client);
  const minutes = sumMinutes(rows);
  const billable = rows.reduce((sum, row) => sum + row.billable_minutes, 0);
  const showsWorth = rows.some((row) => row.worth !== undefined);
  const worth = formatAmounts(sumAmounts(rows.flatMap((row) => row.worth ?? [])));
  const withMonthlyHours = (report?.clients ?? []).filter(
    ({ id, monthly_hours }) => monthly_hours && (client === ALL_CLIENTS || client === id)
  );
  const over = withMonthlyHours.filter(
    ({ id, monthly_hours }) => sumMinutes(rows.filter((row) => row.client_id === id)) > (monthly_hours ?? 0) * 60
  );
  const getClientName = (id: string | null) => report?.clients.find((item) => item.id === id)?.name ?? null;
  const isUnused = report?.rows.length === 0 && client === ALL_CLIENTS;

  const handleExport = async () => {
    setIsExporting(true);
    try {
      await exportTime(workspaceSlug, filters, [
        { label: t("time.form.day"), value: (entry) => entry.date },
        { label: t("time.report.client"), value: (entry) => getClientName(entry.client_id) ?? "" },
        {
          label: t("time.report.project"),
          value: (entry) => report?.projects.find(({ id }) => id === entry.project_id)?.name ?? "",
        },
        { label: t("time.form.work_item"), value: getEntryName },
        { label: t("time.form.note"), value: (entry) => entry.note },
        { label: t("time.report.person"), value: (entry) => entry.user_name },
        { label: t("time_weeks.entry.added_by_title"), value: (entry) => entry.added_by ?? "" },
        ...(report?.asks_approval
          ? [
              {
                label: t("time_weeks.approval.title"),
                value: ({ approval }: TTimeEntry) => t(`time_weeks.approval.${approval}`),
              },
            ]
          : []),
        { label: t("time.report.hours"), value: (entry) => Number((entry.minutes / 60).toFixed(2)) },
        {
          label: t("time.billable"),
          value: (entry) => t(entry.billed_minutes > 0 ? "time.report.yes" : "time.report.no"),
        },
        { label: t("budgets.entry.billed_hours"), value: (entry) => Number((entry.billed_minutes / 60).toFixed(2)) },
        ...(isOn("budgets")
          ? [
              { label: t("budgets.list.name"), value: ({ budget_name }: TTimeEntry) => budget_name ?? "" },
              { label: t("budgets.entry.line"), value: ({ line_name }: TTimeEntry) => line_name ?? "" },
            ]
          : []),
        ...(showsWorth
          ? [
              {
                label: t("time.report.worth"),
                value: ({ worth: item }: TTimeEntry) => (item ? Number(item.amount) : 0),
              },
              { label: t("budgets.list.currency"), value: ({ worth: item }: TTimeEntry) => item?.currency ?? "" },
            ]
          : []),
      ]);
    } catch (exportError) {
      showTimeError(t("time.report.download_failed"), exportError, t("client_portal.common.try_again"));
    } finally {
      setIsExporting(false);
    }
  };

  const here = (list?.entries ?? []).filter(({ can_edit }) => can_edit);
  const isPagePicked = here.length > 0 && here.every(({ id }) => picked.includes(id));
  const canPickMore =
    isPagePicked && pickable === undefined && (list?.total ?? 0) > (list?.entries.length ?? 0);
  const pickedHere = here.filter(({ id }) => picked.includes(id));
  const pickedDays = pickedHere.map(({ date }) => date).sort();
  // The ones that aren't on the page can be in any project of this period
  const pickedProjects = [
    ...new Set(
      picked.length > pickedHere.length
        ? rows.map(({ project_id }) => project_id)
        : pickedHere.flatMap(({ project_id }) => project_id ?? [])
    ),
  ];

  const handlePickAll = async () => {
    const { ids, total } = await timeWeeksService.entryIds(workspaceSlug, filters);
    setPicked(ids.slice(0, MAX_CHANGED));
    setPickable(total);
  };

  const clearPicked = () => {
    setPicked([]);
    setPickable(undefined);
  };

  const show = (change: () => void) => {
    change();
    setLimit(PAGE);
    clearPicked();
  };

  return (
    <>
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              width="fit"
              size="md"
              aria-label={t("time.report.period")}
              options={TIME_PERIODS.map((value) => ({ value, label: t(`time.report.${value}`) }))}
              value={period}
              onValueChange={(value) => {
                const next = TIME_PERIODS.find((other) => other === value);
                if (next) show(() => setPeriod(next));
              }}
            />
            <SelectField
              width="fit"
              size="md"
              aria-label={t("time.report.client")}
              options={[
                { value: ALL_CLIENTS, label: t("time.report.all_clients") },
                ...(report?.clients ?? []).map(({ id, name }) => ({ value: id, label: name })),
                { value: NO_CLIENT, label: t("time.report.no_client") },
              ]}
              value={client}
              onValueChange={(value) => show(() => setClient(value ?? ALL_CLIENTS))}
            />
            <span className="ml-auto">
              <Menu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="ghost"
                      size="md"
                      aria-label={t("aria_labels.common.more_actions")}
                      icon={<Icon icon={MoreHorizontalOutline} />}
                      loading={isExporting}
                    />
                  }
                />
                <MenuContent side="bottom" align="end">
                  <MenuItem
                    icon={<Icon icon={DownloadOutline} />}
                    label={t("time.report.download")}
                    disabled={!list?.total}
                    onClick={() => void handleExport()}
                  />
                  <MenuItem
                    icon={<Icon icon={HistoryOutline} />}
                    label={t("time_weeks.changes.title")}
                    onClick={() => setIsChangesOpen(true)}
                  />
                </MenuContent>
              </Menu>
            </span>
          </div>
          {error && !report ? (
            <PortalLoadError onRetry={() => void mutate()} />
          ) : !report ? (
            <PortalListLoader />
          ) : isUnused ? (
            <EmptyStateDetailed
              align="center"
              assetKey="worklog"
              title={t("time.report.empty_title")}
              description={t("time.report.empty_description")}
              actions={[{ label: t("time.form.log"), variant: "primary", onClick: onLog }]}
            />
          ) : (
            <>
              <StatTiles>
                <StatTile label={t("time.report.hours")} value={formatDuration(minutes)} />
                <StatTile
                  label={t("time.billable")}
                  value={new Intl.NumberFormat(intlLocale, { style: "percent" }).format(
                    minutes ? billable / minutes : 0
                  )}
                >
                  {formatDuration(billable)}
                </StatTile>
                {showsWorth && (
                  <StatTile label={t("time.report.worth")} value={worth || "–"}>
                    {t(billable && !worth ? "time.report.worth_no_rate" : "budgets.entry.worth_description")}
                  </StatTile>
                )}
                {isMonth && withMonthlyHours.length > 0 && (
                  <StatTile
                    label={t("time.report.over")}
                    value={over.length ? String(over.length) : t("time.report.over_none")}
                    isAlert
                  >
                    {over.map(({ name }) => name).join(", ")}
                  </StatTile>
                )}
              </StatTiles>
              <section className="flex flex-col gap-3">
                <Tabs
                  variant="contained"
                  stretch="auto"
                  value={groupBy}
                  onValueChange={(value) => setGroupBy(value as TTimeGroup)}
                >
                  <TabsList aria-label={t("time.report.group_by")}>
                    {GROUPS.map((group) => (
                      <Tab key={group} value={group} label={t(`time.report.${group}`)} />
                    ))}
                  </TabsList>
                </Tabs>
                <TimeReportTable
                  report={report}
                  rows={rows}
                  groupBy={groupBy}
                  isMonth={isMonth}
                  showsWorth={showsWorth}
                />
              </section>
              {list && list.entries.length > 0 && (
                <section className="flex flex-col gap-3">
                  <h2 className="text-body-md-semibold text-primary">{t("time.report.entries")}</h2>
                  <TimeEntriesTable
                    workspaceSlug={workspaceSlug}
                    entries={list.entries}
                    getClientName={getClientName}
                    asksApproval={report.asks_approval}
                    selection={
                      list.entries.some(({ can_edit }) => can_edit)
                        ? { selected: picked, onChange: setPicked, onlyEditable: true }
                        : undefined
                    }
                  />
                  <MoreEntries
                    list={list}
                    error={entries.error}
                    isLoading={entries.isValidating}
                    onMore={() => setLimit(limit + PAGE)}
                    onRetry={() => void entries.mutate()}
                  />
                  <ChangeBar
                    workspaceSlug={workspaceSlug}
                    picked={picked}
                    total={pickable ?? list.total}
                    projectIds={pickedProjects}
                    day={pickedDays.at(-1)}
                    canBill={list.entries.some(({ id, can_bill }) => can_bill && picked.includes(id))}
                    onPickAll={canPickMore ? handlePickAll : undefined}
                    onClear={clearPicked}
                  />
                </section>
              )}
            </>
          )}
      <TimeChanges workspaceSlug={workspaceSlug} isOpen={isChangesOpen} onClose={() => setIsChangesOpen(false)} />
    </>
  );
});
