/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { EditOutline, OverviewOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
// components
import { CatchUpButton } from "@/components/ai/catch-up-button";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { CommonProjectBreadcrumbs } from "@/components/breadcrumbs/common";
import { useProjectCrumbProps } from "@/components/breadcrumbs/use-project-crumb-props";
import { useBudgetLabel } from "@/components/budgets/retainer/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { StatTile, StatTiles } from "@/components/common/stat-tiles";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { MilestoneLine } from "@/components/milestones/milestone-line";
import { ClosedProjectNote } from "@/components/project-closing/closed-project";
import { RuleList } from "@/components/repeating-work/rule-list";
import { dayOf, getIntlLocale, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useModules } from "@/hooks/use-modules";
import { useProjectOverview } from "@/hooks/use-project-overview";
// local imports
import { AttentionList } from "./attention-list";
import { ProjectDetails } from "./details";
import { HealthBadge } from "./health-badge";
import { daysUntil, useDates } from "./helper";
import { ProjectProgressBar } from "./progress-bar";
import { ProjectReports } from "./project-reports";
import { UpdateCard } from "./update-card";
import { UpdateDialog } from "./update-dialog";

const RECENT_UPDATES = 3;

/** How a project is going: the numbers, what needs attention, and what people wrote about it. */
export const ProjectOverviewPage = observer(function ProjectOverviewPage(props: {
  workspaceSlug: string;
  projectId: string;
}) {
  const { workspaceSlug, projectId } = props;
  // states
  const [isPosting, setIsPosting] = useState(false);
  const [showsAllUpdates, setShowsAllUpdates] = useState(false);
  // store hooks
  const { getProjectById, loader } = useProject();
  // hooks
  const { data: overview, error, mutate, canView } = useProjectOverview(workspaceSlug, projectId);
  const projectCrumb = useProjectCrumbProps(workspaceSlug, projectId);
  const { t, currentLocale } = useTranslation();
  const { formatAgo, formatDate } = useDates();
  const formatDuration = useDuration();
  const getHoursLabel = useBudgetLabel();
  const { isOn } = useModules(workspaceSlug);
  // derived values
  const project = getProjectById(projectId);

  if (!project) return null;
  if (!canView) return <NotAuthorizedView section="general" isProjectView />;

  const reload = () => void mutate();

  const renderTiles = () => {
    if (!overview) return null;
    const { budgets, counts, clients, time, updates, waiting } = overview;
    const clientTime = isOn("clients") ? time?.client : null;
    const latest = updates[0];
    const open = counts.todo + counts.started + counts.waiting;
    const total = open + counts.done;
    const deadline = project.target_date;
    const daysLeft = deadline ? daysUntil(deadline) : 0;
    const isLate = daysLeft < 0 && open > 0;

    const getDeadline = () => {
      if (!deadline) return t("project_overview.deadline.none");
      if (isLate) return t("project_overview.deadline.days_late", { count: -daysLeft });
      // Finished work can't be late anymore
      if (daysLeft < 0) return formatDate(deadline);
      if (daysLeft === 0) return t("project_overview.deadline.today");
      return t("project_overview.deadline.days_left", { count: daysLeft });
    };

    return (
      <StatTiles>
        <StatTile
          label={t("project_overview.health.label")}
          value={latest ? <HealthBadge health={latest.health} /> : t("project_overview.health.none")}
        >
          {latest ? `${latest.author}, ${formatAgo(latest.created_at)}` : t("project_overview.health.none_description")}
        </StatTile>
        <StatTile
          label={t("project_overview.progress.label")}
          value={new Intl.NumberFormat(getIntlLocale(currentLocale), { style: "percent" }).format(
            total ? counts.done / total : 0
          )}
        >
          {t("project_overview.progress.done_of_total", { done: counts.done, total })}
        </StatTile>
        <StatTile label={t("project_overview.deadline.label")} value={getDeadline()} isAlert={isLate}>
          {deadline && (daysLeft >= 0 || isLate) && formatDate(deadline)}
        </StatTile>
        {clients.length > 0 && (
          <StatTile
            label={t("project_overview.waiting.label")}
            value={waiting.count || t("project_overview.waiting.none")}
          >
            {waiting.since && t("project_overview.waiting.since", { count: -daysUntil(dayOf(waiting.since)) })}
          </StatTile>
        )}
        {time && (
          <StatTile
            label={t("project_overview.time.label")}
            value={formatDuration(time.minutes)}
            isAlert={Boolean(clientTime && clientTime.minutes > clientTime.monthly_hours * 60)}
          >
            {clientTime &&
              t("project_overview.time.of_client", {
                used: formatDuration(clientTime.minutes),
                total: formatDuration(clientTime.monthly_hours * 60),
              })}
          </StatTile>
        )}
        {budgets.length > 0 && (
          <StatTile
            label={t("budgets.overview.label")}
            value={getHoursLabel(budgets[0])}
            isAlert={budgets[0].attention === "over"}
          >
            <Link href={`/${workspaceSlug}/budgets/${budgets[0].id}/`} className="hover:underline">
              {budgets[0].name}
            </Link>
            {budgets.length > 1 && ` ${t("budgets.overview.more", { count: budgets.length - 1 })}`}
          </StatTile>
        )}
      </StatTiles>
    );
  };

  return (
    <>
      <PageHead title={`${project.name} - ${t("project_overview.title")}`} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs isLoading={loader === "init-loader"}>
                <CommonProjectBreadcrumbs workspaceSlug={workspaceSlug} projectId={projectId} {...projectCrumb} />
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("project_overview.title")}
                      href={`/${workspaceSlug}/projects/${projectId}/overview/`}
                      icon={<OverviewOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                  isLast
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              <CatchUpButton
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                recordType="project"
                recordId={projectId}
                name={project.name}
              />
              {overview && !project.archived_at && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={EditOutline} />}
                  label={t("project_overview.form.post")}
                  onClick={() => setIsPosting(true)}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex h-full flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col gap-8 px-page-x py-6 *:shrink-0 xl:overflow-y-auto">
            <ClosedProjectNote workspaceSlug={workspaceSlug} projectId={projectId} />
            <div className="flex flex-col gap-1">
              <h1 className="text-h4-semibold break-words text-primary">{project.name}</h1>
              <p className="max-w-prose text-body-sm-regular break-words whitespace-pre-wrap text-tertiary">
                {project.description || t("project_overview.no_description")}
              </p>
            </div>
            <MilestoneLine workspaceSlug={workspaceSlug} projectId={projectId} />
            {overview ? (
              <>
                {renderTiles()}
                {!project.archived_at && (
                  <AttentionList
                    workspaceSlug={workspaceSlug}
                    projectId={projectId}
                    overview={overview}
                    onChanged={reload}
                  />
                )}
                <RuleList workspaceSlug={workspaceSlug} projectId={projectId} />
                <ProjectProgressBar counts={overview.counts} hasClient={overview.clients.length > 0} />
              </>
            ) : error ? (
              <PortalLoadError onRetry={reload} />
            ) : (
              <PortalListLoader />
            )}
          </div>
          {overview && (
            <aside className="flex shrink-0 flex-col gap-8 border-t border-subtle px-page-x py-6 xl:w-80 xl:overflow-y-auto xl:border-t-0 xl:border-l xl:px-5">
              <ProjectDetails workspaceSlug={workspaceSlug} projectId={projectId} clients={overview.clients} />
              <ProjectReports workspaceSlug={workspaceSlug} projectId={projectId} />
              <section className="flex flex-col gap-3">
                <h2 className="text-body-sm-semibold text-primary">{t("project_overview.updates.title")}</h2>
                {overview.updates.length > 0 ? (
                  <ul className="flex flex-col gap-3">
                    {overview.updates.slice(0, showsAllUpdates ? undefined : RECENT_UPDATES).map((update) => (
                      <UpdateCard
                        key={update.id}
                        workspaceSlug={workspaceSlug}
                        projectId={projectId}
                        projectName={project.name}
                        clients={overview.clients}
                        update={update}
                        onChanged={reload}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="text-body-xs-regular text-tertiary">{t("project_overview.updates.empty")}</p>
                )}
                {!showsAllUpdates && overview.updates.length > RECENT_UPDATES && (
                  <span className="self-start">
                    <Button
                      variant="secondary"
                      size="sm"
                      stretch="auto"
                      label={t("project_overview.updates.show_all")}
                      onClick={() => setShowsAllUpdates(true)}
                    />
                  </span>
                )}
              </section>
            </aside>
          )}
        </div>
      </ContentWrapper>
      {overview && (
        <UpdateDialog
          isOpen={isPosting}
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          projectName={project.name}
          clients={overview.clients}
          health={overview.updates[0]?.health ?? "on_track"}
          onClose={() => setIsPosting(false)}
          onSaved={reload}
        />
      )}
    </>
  );
});
