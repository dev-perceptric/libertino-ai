/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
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
import { CloseOutline, SettingsOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TReport, TReportDefinition, TReportSources } from "@plane/types";
// components
import { ContentWrapper } from "@/components/core/content-wrapper";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import useDebounce from "@/hooks/use-debounce";
import { useBackConfirmation } from "@/hooks/use-back-confirmation";
import useReloadConfirmations from "@/hooks/use-reload-confirmation";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { useReloadReports, useReportResult } from "@/hooks/use-reports";
// services
import { ReportsService } from "@/services/reports.service";
// local imports
import { changeDefinition, getFinished, getReportUrl, isSameDefinition, useStartedName } from "../helper";
import { DeleteReportDialog, useCopyReport } from "../report-actions";
import { ReportHistory } from "../report-history";
import { SaveDialog } from "../save-dialog";
import { ScheduleDialog } from "../schedule-dialog";
import { BuilderHeader } from "./builder-header";
import { FilterRow } from "./filter-row";
import type { TReportAction } from "./header-actions";
import { HeaderActions } from "./header-actions";
import { PeriodField } from "./period-field";
import { ReportNumbers } from "./report-numbers";
import { SettingsPanel } from "./settings-panel";

const reportsService = new ReportsService();

const PAGE = 50;
// Long enough for a second click, too short to wait for
const ASK_AFTER = 300;
const SEND = "send";

type TDialog = "details" | "history" | "sharing" | "delete" | "send" | "save" | "save_to_send";

type Props = {
  workspaceSlug: string;
  catalog: TReportSources;
  /** Not there until it's saved */
  report?: TReport;
  /** What it's called before it has a name, as long as it's still about the same */
  startName: string;
  /** The report as it was saved, or the start someone picked */
  saved: TReportDefinition;
  onSaved: (report: TReport) => void;
};

/** A report and everything you can change about it. Each change shows its numbers right away. */
export function ReportBuilder(props: Props) {
  const { workspaceSlug, catalog, report, startName, saved, onSaved } = props;
  // hooks
  const { t } = useTranslation();
  const router = useAppRouter();
  const getStartedName = useStartedName();
  // Only someone who sees every amount says yes to sending it outside the team
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const opens = useSearchParams().get("open");
  // states
  const [draft, setDraft] = useState(saved);
  const [limit, setLimit] = useState(PAGE);
  const [isSaving, setIsSaving] = useState(false);
  const [showsSettings, setShowsSettings] = useState(false);
  const [dialog, setDialog] = useState<TDialog | undefined>(opens === SEND && report?.can_edit ? SEND : undefined);
  // derived values
  const source = catalog.sources.find(({ key }) => key === draft.source) ?? catalog.sources[0];
  const finished = getFinished(draft);
  const isChanged = !isSameDefinition(finished, saved);
  const name = report?.name ?? getStartedName(finished, { name: startName, definition: saved });
  const project = catalog.values.project.find(({ id }) => id === report?.project_id);
  const asked = useDebounce(JSON.stringify(finished), ASK_AFTER);
  const question = {
    ...(report ? { report_id: report.id } : {}),
    definition: JSON.parse(asked) as TReportDefinition,
  };
  // more hooks
  const numbers = useReportResult(workspaceSlug, question, limit);
  const { setShowAlert } = useReloadConfirmations(true, t("reports.leave"));
  useBackConfirmation(isChanged, t("reports.leave"));
  const reloadReports = useReloadReports();
  const copyReport = useCopyReport(workspaceSlug);

  useEffect(() => setShowAlert(isChanged), [isChanged, setShowAlert]);

  useEffect(() => {
    // Loading the page again shouldn't open it again
    if (opens && report) router.replace(getReportUrl(workspaceSlug, report.id));
  }, [opens, report, router, workspaceSlug]);

  const { data: result, error, isOld } = numbers;
  // Until the new numbers are there, the old ones keep their own names, chart and list behind them
  const shown = numbers.answered?.definition ?? question.definition;

  const change = (values: Partial<TReportDefinition>) => {
    setDraft((current) => changeDefinition(source, current, values));
    setLimit(PAGE);
  };

  const restart = (definition: TReportDefinition) => {
    setDraft(definition);
    setLimit(PAGE);
  };

  const handleSave = async () => {
    if (!report) {
      setDialog("save");
      return;
    }
    setIsSaving(true);
    try {
      const next = await reportsService.update(workspaceSlug, report.id, {
        definition: finished,
        // What's counted goes along with the project. A report about clients can't be in one.
        project_id: finished.source === "clients" ? null : report.project_id,
      });
      setDraft(next.definition);
      onSaved(next);
      void reloadReports();
      setToast({ type: "success", title: t("reports.save.saved") });
    } catch (saveError) {
      showTimeError(t("reports.save.failed"), saveError, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!report) return;
    const copy = await copyReport(report, finished);
    if (copy) router.push(getReportUrl(workspaceSlug, copy.id));
  };

  const actions: Record<TReportAction, () => void> = {
    save: () => void handleSave(),
    copy: () => void handleCopy(),
    details: () => setDialog("details"),
    share: () => setDialog("sharing"),
    history: () => setDialog("history"),
    delete: () => setDialog("delete"),
    send: () => setDialog(report ? SEND : "save_to_send"),
  };

  const handleDialogSaved = (next: TReport) => {
    const isSending = dialog === "save_to_send";
    setDialog(undefined);
    onSaved(next);
    if (!report) router.replace(`${getReportUrl(workspaceSlug, next.id)}${isSending ? `?open=${SEND}` : ""}`);
  };

  const settings = (
    <SettingsPanel
      catalog={catalog}
      source={source}
      definition={draft}
      error={isOld ? undefined : error}
      onChange={change}
      onRestart={restart}
    />
  );

  return (
    <>
      <BuilderHeader workspaceSlug={workspaceSlug} name={name}>
        <HeaderActions
          workspaceSlug={workspaceSlug}
          report={report}
          name={name}
          definition={finished}
          isChanged={isChanged}
          isSaving={isSaving}
          onAction={(action) => actions[action]()}
        />
      </BuilderHeader>
      <ContentWrapper>
        <div className="flex h-full overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-page-x py-6">
            <div className="flex flex-col gap-1">
              <h1 className="text-h4-semibold break-words text-primary">{name}</h1>
              {report?.text && <p className="text-body-sm-regular break-words text-tertiary">{report.text}</p>}
              {report?.project_id && (
                <p className="text-body-sm-regular break-words text-tertiary">
                  {t("reports.filter.chip_is", {
                    field: t("reports.fields.project"),
                    value: project?.name ?? t("reports.filter.hidden_project"),
                  })}
                </p>
              )}
            </div>
            {report?.schedule?.needs_confirming && (
              <Banner
                variant="warning"
                placement="inline"
                title={t("reports.send.waits")}
                description={t(seesAll ? "reports.send.needs_confirming" : "reports.send.admin_confirms")}
                actions={
                  seesAll && (
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("reports.send.check")}
                      onClick={() => setDialog(SEND)}
                    />
                  )
                }
              />
            )}
            {report && !report.can_edit && isChanged && (
              <p className="text-body-sm-regular text-secondary">{t("reports.save.not_yours")}</p>
            )}
            <div className="flex flex-col gap-3">
              <PeriodField
                period={draft.period}
                days={isOld ? undefined : result?.period}
                hasDate={Boolean(draft.date)}
                onChange={(period) => change({ period })}
              />
              <div className="flex flex-wrap items-start justify-between gap-2">
                <FilterRow
                  source={source}
                  values={catalog.values}
                  filters={draft.filters}
                  onChange={(filters) => change({ filters })}
                />
                <span className="shrink-0 lg:hidden">
                  <Button
                    variant="secondary"
                    size="md"
                    stretch="auto"
                    icon={<Icon icon={SettingsOutline} />}
                    label={t("reports.settings.change")}
                    onClick={() => setShowsSettings(true)}
                  />
                </span>
              </div>
            </div>
            <ReportNumbers
              workspaceSlug={workspaceSlug}
              source={catalog.sources.find(({ key }) => key === shown.source) ?? source}
              question={{ ...question, definition: shown }}
              isOld={isOld}
              isSlow={numbers.isSlow}
              isLoadingMore={numbers.isLoading}
              result={result}
              error={error}
              onRetry={() => void numbers.mutate()}
              onShowMore={() => setLimit(limit + PAGE)}
              onSort={(sort) => change({ sort })}
              onRemoveFilters={() => change({ filters: [] })}
            />
          </div>
          <aside
            aria-label={t("reports.settings.title")}
            className="hidden w-82 shrink-0 overflow-y-auto border-l border-subtle px-5 py-6 lg:block"
          >
            {settings}
          </aside>
        </div>
      </ContentWrapper>
      <Drawer open={showsSettings} swipeDirection="right" onOpenChange={setShowsSettings}>
        <DrawerPanel variant="overlay" side="end" size="sm" backdrop>
          <DrawerHeader>
            <DrawerTitle>{t("reports.settings.title")}</DrawerTitle>
            <DrawerHeaderActions side="end">
              <DrawerClose
                render={
                  <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
                }
              />
            </DrawerHeaderActions>
          </DrawerHeader>
          <DrawerBody tabIndex={0}>{settings}</DrawerBody>
        </DrawerPanel>
      </Drawer>
      <SaveDialog
        workspaceSlug={workspaceSlug}
        part="all"
        definition={finished}
        startName={name}
        note={dialog === "save_to_send" ? t("reports.send.save_first") : undefined}
        isOpen={dialog === "save" || dialog === "save_to_send"}
        onClose={() => setDialog(undefined)}
        onSaved={handleDialogSaved}
      />
      {report && (
        <>
          <SaveDialog
            workspaceSlug={workspaceSlug}
            part={dialog === "sharing" ? "sharing" : "details"}
            report={report}
            definition={report.definition}
            isOpen={dialog === "details" || dialog === "sharing"}
            onClose={() => setDialog(undefined)}
            onSaved={handleDialogSaved}
          />
          <ScheduleDialog
            workspaceSlug={workspaceSlug}
            report={report}
            hasChanges={isChanged}
            isOpen={dialog === SEND}
            onClose={() => setDialog(undefined)}
            onSaved={() => undefined}
          />
          <ReportHistory
            workspaceSlug={workspaceSlug}
            reportId={report.id}
            catalog={catalog}
            isOpen={dialog === "history"}
            onClose={() => setDialog(undefined)}
          />
          <DeleteReportDialog
            workspaceSlug={workspaceSlug}
            report={report}
            isOpen={dialog === "delete"}
            onClose={() => setDialog(undefined)}
            onDeleted={() => router.push(getReportUrl(workspaceSlug))}
          />
        </>
      )}
    </>
  );
}
