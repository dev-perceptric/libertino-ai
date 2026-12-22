/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { TimeTrackingOutline } from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useTimeEntries, useTimeReport } from "@/hooks/use-time-tracking";
// local imports
import { TimeEntriesTable } from "./entries-table";
import { exportTime } from "./export-time";
import { getIntlLocale, showTimeError, useDuration } from "./helper";
import { LogTimeDialog } from "./log-time-dialog";
import type { TTimeGroup } from "./report-table";
import { sumMinutes, TimeReportTable } from "./report-table";
import type { TTimePeriod } from "./use-period";
import { TIME_PERIODS, usePeriodDays } from "./use-period";

const PAGE = 50;
const ALL_CLIENTS = "all";
const NO_CLIENT = "none";
const GROUPS: TTimeGroup[] = ["client", "person", "project"];

function Tile(props: { label: string; value: string; children?: ReactNode; isAlert?: boolean }) {
  const { label, value, children, isAlert } = props;
  return (
    <div className="-mr-px -mb-px flex min-w-0 flex-col gap-0.5 border-r border-b border-subtle px-4 py-3.5">
      <dt className="text-caption-md-regular text-tertiary">{label}</dt>
      <dd className="text-h5-semibold text-primary tabular-nums">{value}</dd>
      {children && (
        <dd className={cn("text-caption-md-regular", isAlert ? "text-danger-primary" : "text-tertiary")}>{children}</dd>
      )}
    </div>
  );
}

/** Where the team's hours go: per client, person or project, with what they're worth for admins. */
export const TimePage = observer(function TimePage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [period, setPeriod] = useState<TTimePeriod>("this_month");
  const [client, setClient] = useState(ALL_CLIENTS);
  const [groupBy, setGroupBy] = useState<TTimeGroup>("client");
  const [limit, setLimit] = useState(PAGE);
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const canView = isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE);
  // hooks
  const { start, end, isMonth } = usePeriodDays(period);
  const filters = { start, end, ...(client === ALL_CLIENTS ? {} : { client }) };
  const { data: report, error, mutate } = useTimeReport(canView ? workspaceSlug : undefined, { start, end });
  const { data: list, isLoading: isLoadingEntries } = useTimeEntries(canView ? workspaceSlug : undefined, {
    ...filters,
    limit,
  });
  const { t, currentLocale } = useTranslation();
  const intlLocale = getIntlLocale(currentLocale);
  const formatDuration = useDuration();
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const formatMoney = (amount: number) =>
    new Intl.NumberFormat(intlLocale, { style: "currency", currency: currentWorkspace?.currency ?? "USD" }).format(
      amount
    );
  const rows = (report?.rows ?? []).filter((row) => client === ALL_CLIENTS || (row.client_id ?? NO_CLIENT) === client);
  const minutes = sumMinutes(rows);
  const billable = rows.reduce((sum, row) => sum + row.billable_minutes, 0);
  const worth = rows.reduce((sum, row) => sum + (row.worth ?? 0), 0);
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
        { label: t("time.form.work_item"), value: (entry) => entry.work_item },
        { label: t("time.form.note"), value: (entry) => entry.note },
        { label: t("time.report.person"), value: (entry) => entry.user_name },
        { label: t("time.report.hours"), value: (entry) => Number((entry.minutes / 60).toFixed(2)) },
        {
          label: t("time.billable"),
          value: (entry) => t(entry.client_id && entry.is_billable ? "time.report.yes" : "time.report.no"),
        },
        ...(isAdmin
          ? [
              {
                label: `${t("time.report.worth")} (${currentWorkspace?.currency})`,
                value: (entry: TTimeEntry) => entry.worth ?? 0,
              },
            ]
          : []),
      ]);
    } catch (exportError) {
      showTimeError(t("time.report.download_failed"), exportError, t("client_portal.common.try_again"));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("time.title")}` : undefined} />
      <LogTimeDialog workspaceSlug={workspaceSlug} isOpen={isLogOpen} onClose={() => setIsLogOpen(false)} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("time.title")}
                      icon={<TimeTrackingOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {!isUnused && (
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t("time.report.download")}
                  loading={isExporting}
                  disabled={!list?.total}
                  onClick={() => void handleExport()}
                />
              )}
              <Button
                variant="primary"
                size="md"
                stretch="auto"
                label={t("time.form.log")}
                onClick={() => setIsLogOpen(true)}
              />
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-6 px-page-x py-6">
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              width="fit"
              size="md"
              aria-label={t("time.report.period")}
              options={TIME_PERIODS.map((value) => ({ value, label: t(`time.report.${value}`) }))}
              value={period}
              onValueChange={(value) => {
                if (!value) return;
                setPeriod(value as TTimePeriod);
                setLimit(PAGE);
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
              onValueChange={(value) => {
                setClient(value ?? ALL_CLIENTS);
                setLimit(PAGE);
              }}
            />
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
              actions={[{ label: t("time.form.log"), variant: "primary", onClick: () => setIsLogOpen(true) }]}
            />
          ) : (
            <>
              <dl className="grid grid-cols-2 overflow-hidden rounded-lg border border-subtle md:auto-cols-fr md:grid-flow-col md:grid-cols-none">
                <Tile label={t("time.report.hours")} value={formatDuration(minutes)} />
                <Tile
                  label={t("time.billable")}
                  value={new Intl.NumberFormat(intlLocale, { style: "percent" }).format(
                    minutes ? billable / minutes : 0
                  )}
                >
                  {formatDuration(billable)}
                </Tile>
                {isAdmin && (
                  <Tile label={t("time.report.worth")} value={formatMoney(worth)}>
                    {t(billable && !worth ? "time.report.worth_no_rate" : "time.report.worth_description")}
                  </Tile>
                )}
                {isMonth && withMonthlyHours.length > 0 && (
                  <Tile
                    label={t("time.report.over")}
                    value={over.length ? String(over.length) : t("time.report.over_none")}
                    isAlert
                  >
                    {over.map(({ name }) => name).join(", ")}
                  </Tile>
                )}
              </dl>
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
                  formatMoney={isAdmin ? formatMoney : undefined}
                />
              </section>
              {list && list.entries.length > 0 && (
                <section className="flex flex-col gap-3">
                  <h2 className="text-body-md-semibold text-primary">{t("time.report.entries")}</h2>
                  <TimeEntriesTable
                    workspaceSlug={workspaceSlug}
                    entries={list.entries}
                    getClientName={getClientName}
                  />
                  {list.entries.length < list.total && (
                    <span className="self-center">
                      <Button
                        variant="secondary"
                        size="md"
                        stretch="auto"
                        label={t("time.report.show_more")}
                        loading={isLoadingEntries}
                        onClick={() => setLimit(limit + PAGE)}
                      />
                    </span>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </ContentWrapper>
    </>
  );
});
