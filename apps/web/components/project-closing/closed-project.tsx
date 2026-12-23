/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useState } from "react";
import { observer } from "mobx-react";
import { usePathname } from "next/navigation";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
// components
import { CommonProjectBreadcrumbs } from "@/components/breadcrumbs/common";
import { useProjectCrumbProps } from "@/components/breadcrumbs/use-project-crumb-props";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { useDates } from "@/components/project-overview/helper";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useProjectClosing } from "@/hooks/use-project-closing";
// local imports
import { ReopenProjectDialog } from "./reopen-dialog";

type Props = { workspaceSlug: string; projectId: string };

type TClosedProject = {
  /** When it was closed, by whom, and who can open it again. */
  description: string;
  canReopen: boolean;
};

/** Undefined while the project is open. */
const useClosedProject = ({ workspaceSlug, projectId }: Props): TClosedProject | undefined => {
  // store hooks
  const { getProjectById } = useProject();
  const { allowPermissions } = useUserPermissions();
  // derived values
  const archivedAt = getProjectById(projectId)?.archived_at;
  const canReopen =
    allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.PROJECT, workspaceSlug, projectId) ||
    allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  // hooks
  const { data: closing } = useProjectClosing(workspaceSlug, archivedAt ? projectId : null);
  const { formatDate } = useDates();
  const { t } = useTranslation();

  if (!archivedAt) return undefined;
  const date = formatDate(dayOf(archivedAt.toString()));
  const closed = closing?.closed_by
    ? t("project_closing.closed.by", { name: closing.closed_by, date })
    : t("project_closing.closed.on", { date });
  return { description: canReopen ? closed : `${closed} ${t("project_closing.closed.ask")}`, canReopen };
};

/** For the pages of a closed project that still have something to read. */
export const ClosedProjectNote = observer(function ClosedProjectNote(props: Props) {
  const { workspaceSlug, projectId } = props;
  // states
  const [isReopening, setIsReopening] = useState(false);
  // store hooks
  const { getProjectById } = useProject();
  // hooks
  const closed = useClosedProject(props);
  const { t } = useTranslation();
  // derived values
  const project = getProjectById(projectId);

  if (!project || !closed) return null;

  return (
    <>
      <Banner
        placement="inline"
        variant="neutral"
        title={t("project_closing.closed.title")}
        description={closed.description}
        actions={
          closed.canReopen ? (
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("project_closing.reopen.action")}
              onClick={() => setIsReopening(true)}
            />
          ) : undefined
        }
      />
      <ReopenProjectDialog
        workspaceSlug={workspaceSlug}
        project={project}
        isOpen={isReopening}
        onClose={() => setIsReopening(false)}
      />
    </>
  );
});

/**
 * Shows that a project is closed in place of its pages. Their lists are empty then, which looks like a new project.
 * The overview stays, with a note of its own.
 */
export const ClosedProjectGate = observer(function ClosedProjectGate(props: Props & { children: ReactNode }) {
  const { workspaceSlug, projectId, children } = props;
  // states
  const [isReopening, setIsReopening] = useState(false);
  // router
  const router = useAppRouter();
  const pathname = usePathname();
  // store hooks
  const { getProjectById, loader } = useProject();
  const { allowPermissions } = useUserPermissions();
  // hooks
  const closed = useClosedProject({ workspaceSlug, projectId });
  const projectCrumb = useProjectCrumbProps(workspaceSlug, projectId);
  const { t } = useTranslation();
  // derived values
  const project = getProjectById(projectId);
  const overviewUrl = `/${workspaceSlug}/projects/${projectId}/overview/`;
  const canSeeOverview = allowPermissions(
    [EUserPermissions.ADMIN, EUserPermissions.MEMBER],
    EUserPermissionsLevel.PROJECT,
    workspaceSlug,
    projectId
  );

  if (!project || !closed || `${pathname}/`.startsWith(overviewUrl)) return <>{children}</>;

  return (
    <>
      <PageHead title={project.name} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs isLoading={loader === "init-loader"}>
                <CommonProjectBreadcrumbs workspaceSlug={workspaceSlug} projectId={projectId} {...projectCrumb} />
              </Breadcrumbs>
            </Header.LeftItem>
          </Header>
        }
      />
      <ContentWrapper>
        <EmptyStateDetailed
          align="center"
          assetKey="project"
          rootClassName="px-page-x"
          title={t("project_closing.closed.title")}
          description={closed.description}
          actions={[
            ...(closed.canReopen
              ? [
                  {
                    label: t("project_closing.reopen.action"),
                    variant: "primary" as const,
                    onClick: () => setIsReopening(true),
                  },
                ]
              : []),
            ...(canSeeOverview
              ? [
                  {
                    label: t("project_overview.title"),
                    variant: "secondary" as const,
                    onClick: () => router.push(overviewUrl),
                  },
                ]
              : []),
          ]}
        />
      </ContentWrapper>
      <ReopenProjectDialog
        workspaceSlug={workspaceSlug}
        project={project}
        isOpen={isReopening}
        onClose={() => setIsReopening(false)}
      />
    </>
  );
});
