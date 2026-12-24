/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Button } from "@makeplane/propel/components/button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { ApproverOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TApprovalScope } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { OpenModulesButton } from "@/components/module-switches/open-modules-button";
import { useModuleNames } from "@/components/module-switches/use-module-names";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useApprovalCount, useApprovalSettings, useStandIn } from "@/hooks/use-approvals";
// local imports
import { ApprovalsList } from "./approvals-list";
import { APPROVAL_MODULES } from "./helper";
import { StandInDialog } from "./stand-in-dialog";
import { useStandInText } from "./use-stand-in-text";

/** Everything that waits for a yes, from every module, in one place. */
export const ApprovalsPage = observer(function ApprovalsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [scope, setScope] = useState<TApprovalScope>("mine");
  const [isAwayOpen, setIsAwayOpen] = useState(false);
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { data: currentUser } = useUser();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const {
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const canView =
    isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  // hooks
  const { isUsed } = useApprovalCount(workspaceSlug);
  const { data: standIn } = useStandIn(workspaceSlug, canView);
  const { data: settings } = useApprovalSettings(workspaceSlug, isAdmin && !isUsed);
  const { t } = useTranslation();
  const getStandInText = useStandInText("own");
  const getNames = useModuleNames();
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const canTurnOn = !isUsed && Boolean(settings?.kinds.some((kind) => kind.can_switch && !kind.is_on));
  const needsModule = !isUsed && settings?.kinds.length === 0;
  const colleagues = (workspaceMemberIds ?? [])
    .map((id) => getWorkspaceMemberDetails(id))
    .filter((details) => details && details.member?.id !== currentUser?.id && details.role > EUserPermissions.GUEST)
    .flatMap((details) => (details ? [{ id: details.member.id, name: details.member.display_name }] : []));

  const renderEmpty = () => {
    if (scope === "all")
      return <EmptyStateDetailed align="center" assetKey="approval" title={t("approvals.empty_everyone")} />;
    if (needsModule)
      return (
        <EmptyStateDetailed
          align="center"
          assetKey="approval"
          title={t("approvals.empty_title")}
          description={t("approvals.settings.no_kinds", { modules: getNames(APPROVAL_MODULES) })}
          customButton={<OpenModulesButton workspaceSlug={workspaceSlug} />}
        />
      );
    return (
      <EmptyStateDetailed
        align="center"
        assetKey="approval"
        title={t("approvals.empty_title")}
        description={t(canTurnOn ? "approvals.off_description" : "approvals.empty_description")}
        customButton={
          canTurnOn && (
            <AnchorButton
              variant="secondary"
              size="lg"
              label={t("approvals.open_settings")}
              render={<Link href={`/${workspaceSlug}/settings/approvals/`} />}
            />
          )
        }
      />
    );
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("approvals.title")}` : undefined} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("approvals.title")}
                      icon={<ApproverOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {isUsed && !standIn && (
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t("approvals.away.action")}
                  onClick={() => setIsAwayOpen(true)}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="mx-auto flex w-full max-w-200 flex-1 flex-col gap-4 px-page-x py-6">
          {standIn && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-subtle bg-layer-1 px-4 py-2">
              <p className="min-w-0 text-body-xs-regular break-words text-primary">{getStandInText(standIn)}</p>
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("approvals.away.change")}
                onClick={() => setIsAwayOpen(true)}
              />
            </div>
          )}
          {isAdmin && isUsed && (
            <Tabs
              variant="contained"
              stretch="auto"
              value={scope}
              onValueChange={(value) => setScope(value === "all" ? "all" : "mine")}
            >
              <TabsList aria-label={t("approvals.title")}>
                <Tab value="mine" label={t("approvals.mine")} />
                <Tab value="all" label={t("approvals.everyone")} />
              </TabsList>
            </Tabs>
          )}
          <ApprovalsList
            key={scope}
            workspaceSlug={workspaceSlug}
            scope={scope}
            canView={canView}
            empty={renderEmpty()}
          />
        </div>
      </ContentWrapper>
      <StandInDialog
        workspaceSlug={workspaceSlug}
        options={colleagues}
        standIn={standIn ?? null}
        isOpen={isAwayOpen}
        onClose={() => setIsAwayOpen(false)}
      />
    </>
  );
});
