/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import {
  CloseOutline,
  DeleteOutline,
  EditOutline,
  DollarOutline,
  MembersOutline,
  MoreHorizontalOutline,
  RefreshOutline,
} from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { Loader } from "@plane/blocks/skeleton";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealStage } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { DealProposals } from "@/components/proposals/team/deal-proposals";
import { Timeline } from "@/components/team-notes/timeline";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useDeal, useDealStages, useReloadDeals } from "@/hooks/use-deals";
// services
import { DealService } from "@/services/deal.service";
// local imports
import { StartProgress } from "./close/start-progress";
import { EditDealDialog } from "./deal/edit-dialog";
import { DealFacts } from "./deal/facts";
import { PeopleDialog } from "./deal/people-dialog";
import { RetainerDialog } from "./deal/retainer-dialog";
import { ServicesTab } from "./deal/services-tab";
import { StageBar } from "./deal/stage-bar";
import { DealSteps } from "./deal/steps";
import { useDealChanges } from "./deal/use-deal-changes";
import { useDealNames } from "./helper";
import { loseDialog, winWizard } from "./opener";

const dealService = new DealService();

const TABS = ["services", "proposal", "notes", "activity"] as const;
type TTab = (typeof TABS)[number];

type TDialog = "edit" | "people" | "retainer" | "once" | "reopen" | "delete";

const DealBody = observer(function DealBody(props: {
  workspaceSlug: string;
  deal: TDealDetail;
  dialog: TDialog | undefined;
  setDialog: (dialog: TDialog | undefined) => void;
  show: (deal: TDealDetail) => void;
}) {
  const { workspaceSlug, deal, dialog, setDialog, show } = props;
  // states
  // A note that isn't saved yet waits there while someone looks at another tab
  const [hasOpenedNotes, setHasOpenedNotes] = useState(false);
  // The server forgets a job that ended, and how it ended still has to be said
  const [jobId, setJobId] = useState(deal.start_job?.is_mine ? deal.start_job.id : undefined);
  const [isDeleting, setIsDeleting] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // router
  const router = useAppRouter();
  // The tab is part of the address, so a link can point to it
  const asked = useSearchParams().get("tab");
  // hooks
  const { data: stages, error: stagesError, mutate: reloadStages } = useDealStages(workspaceSlug);
  const changes = useDealChanges(workspaceSlug, deal.id, show);
  const reload = useReloadDeals();
  const names = useDealNames();
  const { t } = useTranslation();
  // derived values
  const runningId = deal.start_job?.is_mine ? deal.start_job.id : undefined;
  if (runningId && runningId !== jobId) setJobId(runningId);
  const canChange = deal.can_edit && !deal.start_job;
  const tab = TABS.find((value) => value === asked) ?? TABS[0];
  if (tab === "notes" && !hasOpenedNotes) setHasOpenedNotes(true);
  const close = (): void => setDialog(undefined);
  const handleJobEnd = useCallback((): void => {
    setJobId(undefined);
    void reload();
  }, [reload]);

  const handleMove = async (stage: TDealStage): Promise<void> => {
    const isMoved = await changes.run(() => dealService.move(workspaceSlug, deal.id, stage.id));
    if (isMoved) setAnnouncement(t("deals.move.done", { stage: names.stage(stage) }));
  };

  const setTab = (next: TTab): void => router.replace(`/${workspaceSlug}/deals/${deal.id}/?tab=${next}`);

  const handleDelete = async (): Promise<void> => {
    setIsDeleting(true);
    try {
      await dealService.remove(workspaceSlug, deal.id);
      setToast({ type: "success", title: t("deals.remove.done", { name: deal.name }) });
      router.push(`/${workspaceSlug}/deals/`);
      void reload();
    } catch (error) {
      showTimeError(t("deals.remove.failed"), error, t("client_portal.common.try_again"));
      setIsDeleting(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="min-w-0 text-h4-semibold break-words text-primary">{deal.name}</h1>
        <p className="text-body-sm-regular break-words text-tertiary">
          {deal.client.can_open ? (
            <Link
              href={`/${workspaceSlug}/clients/${deal.client.id}/`}
              className="hover:text-secondary hover:underline"
            >
              {deal.client.name}
            </Link>
          ) : (
            deal.client.name
          )}
          {deal.people.length > 0 &&
            ` · ${t("deals.people.with", { names: deal.people.map(({ name }) => name).join(", ") })}`}
        </p>
        {!deal.can_edit && (
          <p className="text-body-sm-regular text-secondary">
            {deal.owner ? t("deals.reading_only", { owner: deal.owner.name }) : t("deals.reading_only_admins")}
          </p>
        )}
      </div>
      {jobId ? (
        <StartProgress workspaceSlug={workspaceSlug} deal={deal} jobId={jobId} onEnd={handleJobEnd} />
      ) : (
        deal.start_job && (
          <p
            role="status"
            className="rounded-lg border border-subtle bg-layer-1 px-4 py-3 text-body-sm-regular text-secondary"
          >
            {t("deals.starting")}
          </p>
        )
      )}
      {stages ? (
        <StageBar
          deal={deal}
          stages={stages.stages}
          canMove={canChange}
          onMove={(stage) => void handleMove(stage)}
          onReopen={() => setDialog("reopen")}
        />
      ) : stagesError ? (
        <PortalLoadError onRetry={() => void reloadStages()} />
      ) : (
        <Loader>
          <Loader.Item height="36px" width="100%" />
        </Loader>
      )}
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>
      <DealFacts
        workspaceSlug={workspaceSlug}
        deal={deal}
        canChange={canChange}
        changes={changes}
        onRetainer={() => setDialog("retainer")}
      />
      {deal.project && (
        <p className="text-body-sm-regular text-secondary">
          {t("deals.project")}{" "}
          <Link
            href={`/${workspaceSlug}/projects/${deal.project.id}/issues/`}
            className="text-primary underline underline-offset-2"
          >
            {deal.project.name}
          </Link>
        </p>
      )}
      <DealSteps workspaceSlug={workspaceSlug} deal={deal} canChange={canChange} changes={changes} />
      <Tabs variant="contained" stretch="auto" value={tab} onValueChange={(value) => setTab(value as TTab)}>
        <TabsList aria-label={t("deals.tabs.label")}>
          {TABS.map((value) => (
            <Tab key={value} value={value} label={t(`deals.tabs.${value}`)} />
          ))}
        </TabsList>
        <TabsPanel value="services">
          <div className="pt-6">
            <ServicesTab workspaceSlug={workspaceSlug} deal={deal} canChange={canChange} />
          </div>
        </TabsPanel>
        <TabsPanel value="proposal">
          <div className="pt-6">
            <DealProposals workspaceSlug={workspaceSlug} deal={deal} />
          </div>
        </TabsPanel>
        <TabsPanel value="notes" keepMounted={hasOpenedNotes}>
          <div className="pt-6">
            <Timeline workspaceSlug={workspaceSlug} subject={{ type: "deals", id: deal.id }} onlyNotes canWrite />
          </div>
        </TabsPanel>
        <TabsPanel value="activity">
          <div className="pt-6">
            <Timeline workspaceSlug={workspaceSlug} subject={{ type: "deals", id: deal.id }} />
          </div>
        </TabsPanel>
      </Tabs>
      <EditDealDialog
        workspaceSlug={workspaceSlug}
        deal={deal}
        isOpen={dialog === "edit"}
        onSaved={show}
        onClose={close}
      />
      <PeopleDialog
        workspaceSlug={workspaceSlug}
        deal={deal}
        isOpen={dialog === "people"}
        onSaved={show}
        onClose={close}
      />
      <RetainerDialog
        workspaceSlug={workspaceSlug}
        deal={deal}
        isOpen={dialog === "retainer"}
        onSaved={show}
        onClose={close}
      />
      <ConfirmDialog
        isOpen={dialog === "once"}
        variant="primary"
        title={t("deals.once.title")}
        content={t("deals.once.text")}
        primaryButtonText={{ loading: t("deals.once.action"), default: t("deals.once.action") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={changes.isBusy}
        handleClose={close}
        handleSubmit={async () => {
          if (await changes.run(() => dealService.setKind(workspaceSlug, deal.id, { kind: "one_off" }))) close();
        }}
      />
      <ConfirmDialog
        isOpen={dialog === "reopen"}
        variant="primary"
        title={t("deals.reopen.title")}
        content={t(deal.state === "won" ? "deals.reopen.won" : "deals.reopen.lost")}
        primaryButtonText={{ loading: t("deals.reopen.action"), default: t("deals.reopen.action") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={changes.isBusy}
        handleClose={close}
        handleSubmit={async () => {
          if (await changes.run(() => dealService.reopen(workspaceSlug, deal.id))) close();
        }}
      />
      <ConfirmDialog
        isOpen={dialog === "delete"}
        title={t("deals.remove.title", { name: deal.name })}
        content={t("deals.remove.text")}
        primaryButtonText={{ loading: t("deals.remove.action"), default: t("deals.remove.action") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isDeleting}
        handleClose={close}
        handleSubmit={handleDelete}
      />
    </>
  );
});

/** One deal: where it stands, what it's worth, what to do next and what was said. */
export const DealPage = observer(function DealPage(props: { workspaceSlug: string; dealId: string }) {
  const { workspaceSlug, dealId } = props;
  // states
  const [dialog, setDialog] = useState<TDialog>();
  // router
  const router = useAppRouter();
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { data: deal, error, mutate, canSee, show, isMissing } = useDeal(workspaceSlug, dealId);
  const { t } = useTranslation();
  if (workspaceUserInfo && !canSee) return <NotAuthorizedView section="general" />;
  // derived values
  const canChange = Boolean(deal?.can_edit && !deal.start_job);
  const isOpen = deal?.state === "open";
  const isWon = deal?.state === "won";

  const renderBody = () => {
    // A deal that was deleted, or that's not theirs anymore, goes away even when it was on screen
    if (isMissing)
      return (
        <EmptyStateCompact
          assetKey="search"
          title={t("deals.missing.title")}
          actions={[
            {
              label: t("deals.missing.action"),
              variant: "secondary",
              onClick: () => router.push(`/${workspaceSlug}/deals/`),
            },
          ]}
          rootClassName="py-10"
        />
      );
    if (deal)
      return (
        <DealBody
          key={deal.id}
          workspaceSlug={workspaceSlug}
          deal={deal}
          dialog={dialog}
          setDialog={setDialog}
          show={show}
        />
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  const renderActions = (one: TDealDetail) => (
    <>
      {isOpen && (
        <>
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("deals.stages.won")}
            onClick={() => winWizard.open({ id: one.id, name: one.name })}
          />
          <span className="max-sm:hidden">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("deals.stages.lost")}
              onClick={() => loseDialog.open({ id: one.id, name: one.name })}
            />
          </span>
        </>
      )}
      {isWon && !one.started_at && (
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("deals.steps.start_work")}
          onClick={() => winWizard.open({ id: one.id, name: one.name, isWon: true })}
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
          {isOpen && (
            <div className="sm:hidden">
              <MenuItem
                icon={<Icon icon={CloseOutline} />}
                label={t("deals.stages.lost")}
                onClick={() => loseDialog.open({ id: one.id, name: one.name })}
              />
            </div>
          )}
          <MenuItem
            icon={<Icon icon={EditOutline} />}
            label={t("deals.edit.action")}
            onClick={() => setDialog("edit")}
          />
          <MenuItem
            icon={<Icon icon={MembersOutline} />}
            label={t("deals.people.action")}
            onClick={() => setDialog("people")}
          />
          {isOpen && (
            <MenuItem
              icon={<Icon icon={RefreshOutline} />}
              label={t(one.kind === "retainer" ? "deals.once.action" : "deals.retainer.action")}
              onClick={() => setDialog(one.kind === "retainer" ? "once" : "retainer")}
            />
          )}
          {!isWon && (
            <MenuItem
              variant="danger"
              icon={<Icon icon={DeleteOutline} />}
              label={t("deals.remove.action")}
              onClick={() => setDialog("delete")}
            />
          )}
        </MenuContent>
      </Menu>
    </>
  );

  return (
    <>
      <PageHead title={deal ? `${deal.name} - ${t("deals.title")}` : t("deals.title")} />
      <AppHeader
        header={
          <Header>
            {/* A long name makes room for the buttons on a phone. It's in the title below */}
            <Header.LeftItem className="min-w-0 max-sm:overflow-hidden max-sm:[&_.truncate]:max-w-[calc(100vw-20rem)]">
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("deals.title")}
                      href={`/${workspaceSlug}/deals/`}
                      icon={<DollarOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                {deal && !isMissing && <Breadcrumbs.Item component={<BreadcrumbLink label={deal.name} isLast />} />}
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>{deal && canChange && !isMissing && renderActions(deal)}</Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-6 px-page-x py-6">{renderBody()}</div>
      </ContentWrapper>
    </>
  );
});
