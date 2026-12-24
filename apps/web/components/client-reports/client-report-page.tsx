/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  AnalyticsOutline,
  DeleteOutline,
  DownloadOutline,
  HistoryOutline,
  MoreHorizontalOutline,
} from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientReport, TClientReportChange, TClientReportCopy } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { useDay } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { usePdf } from "@/components/invoices/helper";
import { HistoryDialog } from "@/components/record-activity/history-dialog";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { getReportUrl } from "@/components/reports/helper";
import { useSpanName } from "@/components/reports/span-name";
import { dayOf, showTimeError } from "@/components/time-tracking/helper";
import { WorkspaceLogo } from "@/components/workspace/logo";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import {
  clientReportsService,
  isMakingPdf,
  useClientReport,
  useClientReportChanges,
  useReloadClientReports,
} from "@/hooks/use-client-reports";
import { useReloadHistory } from "@/hooks/use-record-activity";
// services
import type { TClientReportProblem } from "@/services/client-reports.service";
// local imports
import { getClientReportUrl, getCopy, getReportsUrl } from "./helper";
import { PublishDialog } from "./publish-dialog";
import { ReportBody } from "./report-body";
import { CopyField, ReportEditor } from "./report-editor";
import { ClientReportBadge } from "./report-table";
import { CONFLICT_ID, useReportText } from "./use-report-text";

const RECORD = "client_report";

type TOpen = "publish" | "delete" | "history";

type TViewProps = { workspaceSlug: string; report: TClientReport; show: (report: TClientReport) => void };

/** What went out. It never changes, and a correction is a report of its own. */
function PublishedReport(props: {
  workspaceSlug: string;
  report: TClientReport;
  copy: TClientReportCopy;
  logo: string | null | undefined;
  onCopy: (copy: TClientReportCopy) => void;
}) {
  const { workspaceSlug, report, copy, logo, onCopy } = props;
  const { client_name: client, published_at: at, published_by: by, version, replaces, replaced_by: newer } = report;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const day = at ? dayOf(at) : undefined;
  const date = day ? formatDay(day) : "";
  const renderLink = (label: string, reportId: string) => (
    <Button
      variant="secondary"
      size="sm"
      stretch="auto"
      label={label}
      nativeButton={false}
      render={<Link href={getClientReportUrl(workspaceSlug, reportId)} />}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      {newer && (
        <Banner
          placement="inline"
          variant="neutral"
          description={t("client_reports.published.newer")}
          actions={renderLink(t("client_reports.published.open_newer"), newer)}
        />
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <CopyField copy={copy} onChange={onCopy} />
        {replaces && renderLink(t("client_reports.published.earlier", { version: version - 1 }), replaces)}
      </div>
      <p className="text-body-sm-regular text-secondary">
        {by
          ? t("client_reports.published.about", { name: by.name, date, client })
          : t("client_reports.published.about_nobody", { date, client })}
        {isMakingPdf(report) && ` ${t("client_reports.editor.pdf_busy")}`}
      </p>
      <div className="rounded-lg border border-subtle bg-surface-1 px-4 py-6 sm:px-10 sm:py-10">
        <ReportBody
          content={getCopy(report.content, copy)}
          logo={<WorkspaceLogo logo={logo} name={report.content.agency} />}
          asOf={day}
          empty={report.text ? undefined : t("client_reports.body.nothing")}
        />
      </div>
    </div>
  );
}

const ReportView = observer(function ReportView({ workspaceSlug, report, show }: TViewProps) {
  // states
  const [open, setOpen] = useState<TOpen>();
  const [copy, setCopy] = useState<TClientReportCopy>("full");
  const [wanted, setWanted] = useState<TClientReportChange>();
  const [isBusy, setIsBusy] = useState(false);
  // refs
  const pageRef = useRef<HTMLDivElement>(null);
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { currentWorkspace } = useWorkspace();
  const getSpanName = useSpanName();
  const reload = useReloadClientReports();
  const reloadHistory = useReloadHistory(workspaceSlug, RECORD, report.id);
  const { save, isSaving, getEdit } = useClientReportChanges(workspaceSlug, report, show);
  // derived values
  const { client_name: client, state } = report;
  const isDraft = state === "draft";
  const span = getSpanName(report.first_day, report.last_day);
  const title = `${client} · ${span}`;

  /** Someone else changed it, or it went out in the meantime. What's there now is on screen. */
  const handleProblem = (problem: TClientReportProblem, isAboutContent = false) => {
    if (problem.report) show(problem.report);
    if (problem.code === "published") {
      setToast({ type: "info", title: t("client_reports.editor.published_meanwhile") });
      void refresh();
    } else if (problem.code === "changed")
      setToast({ type: "info", title: t(`client_reports.editor.${isAboutContent ? "content_changed" : "changed"}`) });
    else showTimeError(t("client_reports.editor.save_failed"), problem, t("client_portal.common.try_again"));
  };

  const refresh = async () => {
    try {
      show(await clientReportsService.retrieve(workspaceSlug, report.id));
    } catch (error) {
      showTimeError(t("client_reports.list.failed"), error, t("client_portal.common.try_again"));
    }
  };

  const text = useReportText(report.text, save, handleProblem);
  const pdf = usePdf(async () => {
    if (isDraft) {
      await text.flush();
      await getEdit();
    }
    return clientReportsService.pdf(workspaceSlug, report.id, copy);
  }, `${client} ${span}`);

  const handleChange = async (change: TClientReportChange) => {
    // Changes come faster than answers, so each one builds on what's on screen
    const next = { ...wanted, ...change };
    setWanted(next);
    const problem = await save(change);
    setWanted((current) => (current === next ? undefined : current));
    if (problem) handleProblem(problem);
  };

  const handlePublish = async () => {
    setIsBusy(true);
    const isReady = await text.flush();
    await getEdit();
    setIsBusy(false);
    if (isReady) setOpen("publish");
    // Two people wrote something, and only one of the texts can go out
    else document.getElementById(CONFLICT_ID)?.scrollIntoView({ block: "center" });
  };

  const handlePublished = (published: TClientReport) => {
    show(published);
    setOpen(undefined);
    // The button that opened the dialog is gone now, so the keyboard goes on from the report itself
    requestAnimationFrame(() => pageRef.current?.focus());
    setToast({ type: "success", title: t("client_reports.publish.done", { client }) });
    void reload();
    void reloadHistory();
  };

  const handleCorrect = async () => {
    setIsBusy(true);
    try {
      const draft = await clientReportsService.correct(workspaceSlug, report.id);
      void reload();
      router.push(getClientReportUrl(workspaceSlug, draft.id));
    } catch (error) {
      const problem = (error ?? {}) as TClientReportProblem;
      if (problem.code === "exists" && problem.id) {
        setToast({ type: "info", title: t("client_reports.published.correct_exists") });
        router.push(getClientReportUrl(workspaceSlug, problem.id));
      } else showTimeError(t("client_reports.published.correct_failed"), error, t("client_portal.common.try_again"));
      setIsBusy(false);
    }
  };

  const handleDelete = async () => {
    setIsBusy(true);
    try {
      await clientReportsService.remove(workspaceSlug, report.id);
      setToast({ type: "success", title: t("client_reports.editor.deleted") });
      void reload();
      router.push(getReportsUrl(workspaceSlug));
    } catch (error) {
      showTimeError(t("client_reports.editor.delete_failed"), error, t("client_portal.common.try_again"));
      setIsBusy(false);
      setOpen(undefined);
      void refresh();
    }
  };

  const historyLabels: Record<string, string> = {
    text: t("client_reports.history.text"),
    parts: t("client_reports.history.parts"),
  };
  const isPdfBusy = !isDraft && isMakingPdf(report);
  const saveText =
    isDraft && text.theirs === undefined
      ? t(`client_reports.editor.${isSaving || text.isDirty ? "saving" : "saved"}`)
      : undefined;

  return (
    <>
      <PageHead title={title} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("reports.title")}
                      href={getReportUrl(workspaceSlug)}
                      icon={<AnalyticsOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                <Breadcrumbs.Item
                  component={<BreadcrumbLink label={t("client_reports.title")} href={getReportsUrl(workspaceSlug)} />}
                />
                <Breadcrumbs.Item component={<BreadcrumbLink label={span} isLast />} />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {isDraft && (
                <span role="status" className="text-caption-md-regular whitespace-nowrap text-tertiary max-md:sr-only">
                  {saveText}
                </span>
              )}
              <span className="max-md:hidden">
                <ClientReportBadge report={report} />
              </span>
              <span className="max-md:hidden">
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={DownloadOutline} />}
                  label={t("client_reports.editor.download")}
                  loading={pdf.isLoading}
                  disabled={isPdfBusy}
                  onClick={() => void pdf.download()}
                />
              </span>
              {isDraft && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("client_reports.publish.action")}
                  loading={isBusy && !open}
                  onClick={() => void handlePublish()}
                />
              )}
              {!isDraft && !report.replaced_by && (
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t("client_reports.published.correct")}
                  loading={isBusy}
                  onClick={() => void handleCorrect()}
                />
              )}
              <Menu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="ghost"
                      size="md"
                      aria-label={t("aria_labels.common.more_actions")}
                      icon={<Icon icon={MoreHorizontalOutline} />}
                    />
                  }
                />
                <MenuContent side="bottom" align="end">
                  {!isPdfBusy && (
                    <MenuItem
                      icon={<Icon icon={DownloadOutline} />}
                      label={t("client_reports.editor.download")}
                      onClick={() => void pdf.download()}
                    />
                  )}
                  <MenuItem
                    icon={<Icon icon={HistoryOutline} />}
                    label={t("client_reports.editor.history")}
                    onClick={() => setOpen("history")}
                  />
                  {isDraft && (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        variant="danger"
                        icon={<Icon icon={DeleteOutline} />}
                        label={t("client_reports.editor.delete")}
                        onClick={() => setOpen("delete")}
                      />
                    </>
                  )}
                </MenuContent>
              </Menu>
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div ref={pageRef} tabIndex={-1} className="px-page-x py-6 outline-none">
          {/* On a phone the header has no room for these. A screen reader hears the ones up there */}
          <div className="mb-4 flex items-center gap-2 md:hidden">
            <ClientReportBadge report={report} />
            {saveText && (
              <span aria-hidden className="text-caption-md-regular text-tertiary">
                {saveText}
              </span>
            )}
          </div>
          {isDraft ? (
            <ReportEditor
              report={report}
              wanted={wanted}
              text={text}
              copy={copy}
              logo={currentWorkspace?.logo_url}
              onCopy={setCopy}
              onChange={(change) => void handleChange(change)}
            />
          ) : (
            <PublishedReport
              workspaceSlug={workspaceSlug}
              report={report}
              copy={copy}
              logo={currentWorkspace?.logo_url}
              onCopy={setCopy}
            />
          )}
        </div>
      </ContentWrapper>
      <PublishDialog
        workspaceSlug={workspaceSlug}
        report={report}
        isOpen={isDraft && open === "publish"}
        onClose={() => setOpen(undefined)}
        onPublished={handlePublished}
        onChanged={(problem) => {
          setOpen(undefined);
          handleProblem(problem, true);
        }}
      />
      <ConfirmDialog
        isOpen={open === "delete"}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleDelete}
        isSubmitting={isBusy}
        title={t("client_reports.editor.delete_title")}
        content={t("client_reports.editor.delete_about", { client })}
        primaryButtonText={{
          loading: t("client_portal.common.removing"),
          default: t("client_reports.editor.delete"),
        }}
      />
      <HistoryDialog
        title={t("client_reports.editor.history")}
        isOpen={open === "history"}
        onClose={() => setOpen(undefined)}
      >
        <RecordActivityList
          workspaceSlug={workspaceSlug}
          recordType={RECORD}
          recordId={report.id}
          fieldLabel={(field) => historyLabels[field] ?? field}
        />
      </HistoryDialog>
    </>
  );
});

/** One report for a client: a draft to write, or what went out. */
export const ClientReportPage = observer(function ClientReportPage(props: { workspaceSlug: string; reportId: string }) {
  const { workspaceSlug, reportId } = props;
  // hooks
  const { t } = useTranslation();
  const router = useAppRouter();
  const { workspaceUserInfo } = useUserPermissions();
  const { data: report, error, mutate, canView, show, isMissing } = useClientReport(workspaceSlug, reportId);

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;
  // Another version is another report, and what's typed belongs to the one it was typed in
  if (report && !isMissing)
    return <ReportView key={report.id} workspaceSlug={workspaceSlug} report={report} show={show} />;

  const renderRest = () => {
    if (isMissing)
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("client_reports.editor.gone")}
          description={t("client_reports.editor.gone_about")}
          actions={[
            {
              label: t("client_reports.editor.back"),
              variant: "secondary",
              onClick: () => router.push(getReportsUrl(workspaceSlug)),
            },
          ]}
          rootClassName="py-16"
        />
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={t("client_reports.title")} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("client_reports.title")}
                      href={getReportsUrl(workspaceSlug)}
                      icon={<AnalyticsOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="px-page-x py-6">{renderRest()}</div>
      </ContentWrapper>
    </>
  );
});
