/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
import { useNavigate } from "react-router";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { AnalyticsOutline, DownloadOutline } from "@makeplane/propel/icons";
import { Icon } from "@makeplane/propel/components/icon";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TAnswer, TAnswerClients, TAnswerKey, TAnswerParams, TReportPeriodKey } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import type { THandedReport } from "@/components/reports/builder/builder-page";
import { PeriodField } from "@/components/reports/builder/period-field";
import { getReportUrl } from "@/components/reports/helper";
import { showTimeError } from "@/components/time-tracking/helper";
// helpers
import { saveFile } from "@/helpers/save-file.helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { answersService, useAnswer, useQuestions } from "@/hooks/use-answers";
import { useClients } from "@/hooks/use-clients";
import { useCanSeeReports, useReportReader } from "@/hooks/use-reports";
// local imports
import { AnswerChart } from "./answer-chart";
import { AnswerAges, AnswerThings } from "./answer-extras";
import { AnswerSentence } from "./answer-sentence";
import type { TPickNumber } from "./answer-table";
import { AnswerTable } from "./answer-table";
import { useAnswerWords } from "./helper";
import type { TOpenNumber } from "./number-panel";
import { NumberPanel } from "./number-panel";

const REFUSED = 403;
const MISSING = 404;
/** What the server takes when nobody picked days, when it isn't this month */
const FIRST_PERIODS: Partial<Record<TAnswerKey, TReportPeriodKey>> = { workload: "this_week", missing: "last_week" };

const isAboutClient = (answer: TAnswer | TAnswerClients | undefined): answer is TAnswerClients =>
  Boolean(answer && "needs_client" in answer);

/** What someone asked for, kept in the address so a link opens the same answer. */
const useAsked = () => {
  const router = useAppRouter();
  const search = useSearchParams();
  const asked: TAnswerParams = {
    period: (search.get("period") as TReportPeriodKey | null) ?? undefined,
    start: search.get("start") ?? undefined,
    end: search.get("end") ?? undefined,
    client: search.get("client") ?? undefined,
  };
  const ask = (change: TAnswerParams) => {
    const next = Object.entries({ ...asked, ...change }).flatMap(([key, value]) => (value ? [[key, value]] : []));
    router.replace(`?${new URLSearchParams(next).toString()}`);
  };
  return { asked, ask };
};

type Props = { workspaceSlug: string; questionKey: TAnswerKey };

/** One question, its answer in a sentence, and the numbers it comes from. */
export const AnswerPage = observer(function AnswerPage({ workspaceSlug, questionKey }: Props) {
  // states
  const [number, setNumber] = useState<TOpenNumber>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useAppRouter();
  const reader = useReportReader();
  const getWords = useAnswerWords();
  const { asked, ask } = useAsked();
  const { workspaceUserInfo } = useUserPermissions();
  const canView = useCanSeeReports(workspaceSlug);
  const { data: questions } = useQuestions(workspaceSlug);
  const { data, error, isOld, mutate } = useAnswer(workspaceSlug, questionKey, asked);
  // derived values
  const question = questions?.find(({ key }) => key === questionKey);
  const { data: clients } = useClients(workspaceSlug);
  const answer = data && !isAboutClient(data) ? data : undefined;
  const options = isAboutClient(data)
    ? data.clients
    : clients?.filter((client) => !client.archived_at || client.id === asked.client);
  const status = error?.status;
  // A link to a question that never existed, or that needs a part of the app that's off
  const isMissing = status === MISSING && !asked.client;
  const isClosed = isMissing || status === REFUSED;
  const title = question || data ? t(`answers.question.${questionKey}`) : t("reports.title");

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const handlePick: TPickNumber = ({ row, column, name, currency }) =>
    setNumber({
      id: JSON.stringify([workspaceSlug, questionKey, asked, row, column, currency]),
      title: name,
      about: t(`answers.column.${column}`),
      load: (page) =>
        answersService.records(workspaceSlug, questionKey, { ...asked, ...reader, ...page, row, column, currency }),
    });

  const handleDownload = async () => {
    if (!answer) return;
    setIsSaving(true);
    try {
      const file = await answersService.file(workspaceSlug, questionKey, {
        ...asked,
        ...reader,
        name: title,
        labels: getWords(answer.columns),
      });
      saveFile(file, `${title.replaceAll("/", "-").replaceAll("?", "")}.csv`);
    } catch (fileError) {
      showTimeError(t("answers.download_failed"), fileError, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleChange = () => {
    if (!answer?.builder) return;
    const report: THandedReport = { name: title, definition: answer.builder };
    void navigate(`${getReportUrl(workspaceSlug)}new/`, { state: { report } });
  };

  const renderEmpty = (emptyTitle: string, description: string, action: { label: string; url: string }) => (
    <EmptyStateCompact
      assetKey="chart"
      title={emptyTitle}
      description={description}
      actions={[{ label: action.label, variant: "secondary", onClick: () => router.push(action.url) }]}
      rootClassName="py-16"
    />
  );
  const back = { label: t("answers.back"), url: getReportUrl(workspaceSlug) };

  const renderChart = ({ chart, columns }: TAnswer) => {
    if (!chart) return null;
    // A month in these columns is no row of the table
    if (chart.kind === "columns") return <AnswerChart chart={chart} />;
    const [series] = chart.series;
    const column = columns.find(({ key, has_records: hasRecords }) => key === series?.key && hasRecords);
    const { currency } = chart;
    return (
      <AnswerChart
        chart={chart}
        onPick={
          column &&
          ((key, name) =>
            handlePick({
              // The same client can have a row for each currency
              row: currency ? `${key}:${currency}` : key,
              column: column.key,
              name,
              currency: currency ?? undefined,
            }))
        }
      />
    );
  };

  const renderAnswer = () => {
    if (isMissing) return renderEmpty(t("answers.missing"), t("answers.missing_about"), back);
    if (status === REFUSED) return renderEmpty(t("answers.refused"), t("answers.refused_about"), back);
    if (error?.error && !isOld)
      return (
        <p role="alert" className="text-body-sm-regular text-secondary">
          {error.error}
        </p>
      );
    if (error) return <PortalLoadError onRetry={() => void mutate()} />;
    if (isAboutClient(data))
      return data.clients.length ? (
        <EmptyStateCompact
          assetKey="customer"
          title={t("answers.client.pick")}
          description={t("answers.client.pick_about")}
          rootClassName="py-16"
        />
      ) : (
        renderEmpty(t("answers.client.none"), t("answers.client.none_about"), {
          label: t("answers.client.add"),
          url: `/${workspaceSlug}/clients/`,
        })
      );
    if (!answer)
      return (
        <Loader className="flex flex-col gap-6">
          <Loader.Item height="32px" width="70%" />
          <Loader.Item height="160px" width="100%" />
          <Loader.Item height="240px" width="100%" />
        </Loader>
      );
    return (
      <div className={cn("flex flex-col gap-6 transition-opacity", isOld && "opacity-60")} aria-busy={isOld}>
        <div aria-live="polite">
          <AnswerSentence answer={answer} />
        </div>
        {answer.actions.length > 0 && (
          <span className="flex flex-wrap gap-2">
            {answer.actions.map(({ key, url }) => (
              <Button
                key={key}
                variant="primary"
                size="md"
                stretch="auto"
                label={t(`answers.action.${key}`)}
                nativeButton={false}
                render={<Link href={url} />}
              />
            ))}
          </span>
        )}
        {renderChart(answer)}
        {answer.ages && <AnswerAges ages={answer.ages} />}
        <AnswerTable answer={answer} onPick={handlePick} />
        <AnswerThings title={t("answers.reviews")} things={answer.reviews} />
        <AnswerThings title={t("answers.milestones")} things={answer.milestones} />
      </div>
    );
  };

  const hasPickers = !isClosed && (question?.has_period || question?.needs_client);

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
                {!isClosed && <Breadcrumbs.Item component={<BreadcrumbLink label={title} isLast />} />}
              </Breadcrumbs>
            </Header.LeftItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-page-x py-6">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h1 className={cn("min-w-0 text-body-md-medium break-words text-secondary", isClosed && "sr-only")}>
                {title}
              </h1>
              {answer && (
                <span className="flex flex-wrap gap-2">
                  {answer.builder && (
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("answers.change")}
                      onClick={handleChange}
                    />
                  )}
                  {answer.rows.length > 0 && (
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      icon={<Icon icon={DownloadOutline} />}
                      label={t("answers.download")}
                      loading={isSaving}
                      onClick={() => void handleDownload()}
                    />
                  )}
                </span>
              )}
            </div>
            {hasPickers && (
              <div className="flex flex-wrap items-center gap-2">
                {question?.needs_client && Boolean(options?.length) && (
                  <SelectField
                    size="md"
                    width="fit"
                    aria-label={t("answers.client.label")}
                    placeholder={t("answers.client.pick")}
                    options={(options ?? []).map(({ id, name }) => ({ value: id, label: name }))}
                    value={asked.client ?? null}
                    onValueChange={(client) => client && ask({ client })}
                  />
                )}
                {question?.has_period && !isAboutClient(data) && (
                  <PeriodField
                    period={{
                      key: asked.period ?? FIRST_PERIODS[questionKey] ?? "this_month",
                      start: asked.start,
                      end: asked.end,
                    }}
                    days={answer?.period}
                    hasDate
                    onChange={({ key, start, end }) => ask({ period: key, start, end })}
                  />
                )}
              </div>
            )}
          </div>
          {renderAnswer()}
        </div>
      </ContentWrapper>
      <NumberPanel number={number} onClose={() => setNumber(undefined)} />
    </>
  );
});
