/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef, useState } from "react";
import type { RefObject } from "react";
import { observer } from "mobx-react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  CloseOutline,
  DeleteOutline,
  DollarOutline,
  DownloadOutline,
  MoreHorizontalOutline,
  SettingsOutline,
  ShowOutline,
} from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TProposal } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { useDay } from "@/components/budgets/helper";
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useDeal, useReloadDeals } from "@/hooks/use-deals";
import { useElementWidth } from "@/hooks/use-element-width";
import { proposalService, useDealProposals, useProposal } from "@/hooks/use-proposals";
// local imports
import {
  SEND_ID,
  getDealProposalsPath,
  getMissingLinks,
  getPeoplePath,
  useNewVersion,
  useProposalPdf,
  useProposalProblem,
} from "../helper";
import { AnswerFacts } from "../team/answer-facts";
import { SendWizard } from "../team/send-wizard";
import { ProposalStateBadge } from "../team/state-badge";
import { EditablePage, findTitle } from "./editable-page";
import { EditorPreview, PageAsClient } from "./editor-preview";
import { EditorSide } from "./editor-side";
import { SaveProblem, SaveState } from "./save-state";
import type { TProposalDraft } from "./use-proposal-draft";
import { useProposalDraft } from "./use-proposal-draft";

// The page needs this much next to the side panel
const SIDE_MIN_WIDTH = 900;

type TBarProps = {
  workspaceSlug: string;
  proposal: TProposal;
  deal: TDealDetail | undefined;
  children?: React.ReactNode;
};

function Bar({ workspaceSlug, proposal, deal, children }: TBarProps) {
  // hooks
  const { t } = useTranslation();
  return (
    <AppHeader
      header={
        <Header>
          <Header.LeftItem>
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
              {deal && (
                <Breadcrumbs.Item
                  component={<BreadcrumbLink label={deal.name} href={getDealProposalsPath(workspaceSlug, deal.id)} />}
                />
              )}
              <Breadcrumbs.Item
                component={<BreadcrumbLink label={t("proposals.team.version", { version: proposal.version })} isLast />}
              />
            </Breadcrumbs>
          </Header.LeftItem>
          <Header.RightItem>{children}</Header.RightItem>
        </Header>
      }
    />
  );
}

type TWritingProps = {
  draft: TProposalDraft;
  deal: TDealDetail | undefined;
  workspaceSlug: string;
  missingRef: RefObject<HTMLHeadingElement | null>;
  isSideOpen: boolean;
  onSideOpen: (isOpen: boolean) => void;
};

function Writing(props: TWritingProps) {
  const { draft, deal, workspaceSlug, missingRef, isSideOpen, onSideOpen } = props;
  const { proposal } = draft;
  // router
  const router = useAppRouter();
  // hooks
  const { ref, width } = useElementWidth();
  const { t } = useTranslation();
  // derived values
  const isWide = width === undefined || width >= SIDE_MIN_WIDTH;

  const side = (
    <EditorSide
      draft={draft}
      missing={proposal.missing}
      links={getMissingLinks(workspaceSlug, deal)}
      missingRef={missingRef}
      onTitle={() => {
        onSideOpen(false);
        // The panel gives the focus back when it closes, so the title comes after that
        requestAnimationFrame(() => setTimeout(() => findTitle()?.focus()));
      }}
    />
  );

  return (
    <div ref={ref} className="flex flex-col gap-4">
      {!isWide && (
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={SettingsOutline} />}
            label={
              proposal.missing.length
                ? t("proposals.editor.missing_count", { count: proposal.missing.length })
                : t("proposals.editor.side")
            }
            onClick={() => onSideOpen(true)}
          />
          {/* On a phone the bar above has no room for it */}
          <span className="sm:hidden">
            <SaveState state={draft.state} />
          </span>
        </div>
      )}
      <div className="flex items-start gap-8">
        <div className="w-full max-w-3xl min-w-0 flex-1">
          <EditablePage
            workspaceSlug={workspaceSlug}
            draft={draft}
            clientId={deal?.client.id}
            isRetainer={deal?.kind === "retainer"}
            onOpenServices={() => router.push(`/${workspaceSlug}/deals/${proposal.deal_id}/?tab=services`)}
          />
        </div>
        {isWide && (
          <aside aria-label={t("proposals.editor.side")} className="sticky top-0 w-72 shrink-0">
            {side}
          </aside>
        )}
      </div>
      <Drawer
        open={isSideOpen && !isWide}
        swipeDirection="right"
        onOpenChange={(open) => {
          if (!open) onSideOpen(false);
        }}
      >
        <DrawerPanel variant="overlay" side="end" size="md" backdrop>
          <DrawerHeader>
            <DrawerHeaderContent>
              <DrawerTitle>{t("proposals.editor.side")}</DrawerTitle>
            </DrawerHeaderContent>
            <DrawerHeaderActions side="end">
              <DrawerClose
                render={
                  <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
                }
              />
            </DrawerHeaderActions>
          </DrawerHeader>
          <DrawerBody tabIndex={0}>{side}</DrawerBody>
        </DrawerPanel>
      </Drawer>
    </div>
  );
}

type TViewProps = {
  workspaceSlug: string;
  proposal: TProposal;
  deal: TDealDetail | undefined;
  onSaved: (proposal: TProposal) => void;
  onReload: () => Promise<TProposal>;
  onSend: () => void;
};

/** A draft someone can change. */
function DraftView({ workspaceSlug, proposal: saved, deal, onSaved, onReload, onSend }: TViewProps) {
  // states
  const [isPreview, setIsPreview] = useState(false);
  const [isSideOpen, setIsSideOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  // refs
  const missingRef = useRef<HTMLHeadingElement>(null);
  // router
  const router = useAppRouter();
  // hooks
  const draft = useProposalDraft({ workspaceSlug, proposal: saved, onSaved, onReload });
  const reload = useReloadDeals();
  const showProblem = useProposalProblem();
  const { t } = useTranslation();
  // derived values
  const { proposal, flush, state } = draft;
  const dealPath = getDealProposalsPath(workspaceSlug, proposal.deal_id);

  /** Everything after this works with what's on the server. */
  const whenSaved = async (next: () => void): Promise<void> => {
    setIsBusy(true);
    const isSaved = await flush();
    setIsBusy(false);
    if (isSaved) next();
  };

  const handleSend = (): Promise<void> =>
    whenSaved(() => {
      if (!proposal.missing.length) {
        onSend();
        return;
      }
      setIsPreview(false);
      setIsSideOpen(true);
      // On a phone the list is in a panel that has to open first, and takes the focus itself
      requestAnimationFrame(() => missingRef.current?.focus());
    });

  const handleDelete = async (): Promise<void> => {
    setIsBusy(true);
    try {
      await proposalService.remove(workspaceSlug, proposal.id);
      router.push(dealPath);
      void reload();
    } catch (problem) {
      showProblem(problem, t("proposals.editor.delete_failed"));
      setIsBusy(false);
    }
  };

  return (
    <>
      <Bar workspaceSlug={workspaceSlug} proposal={proposal} deal={deal}>
        <span className="max-sm:hidden">
          <SaveState state={state} />
        </span>
        {!isPreview && (
          <span className="max-sm:hidden">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("proposals.editor.preview")}
              onClick={() => void whenSaved(() => setIsPreview(true))}
            />
          </span>
        )}
        <Button
          id={SEND_ID}
          variant="primary"
          size="md"
          stretch="auto"
          label={t("proposals.editor.send")}
          loading={isBusy && !isDeleting}
          onClick={() => void handleSend()}
        />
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
            {!isPreview && (
              <div className="sm:hidden">
                <MenuItem
                  icon={<Icon icon={ShowOutline} />}
                  label={t("proposals.editor.preview")}
                  onClick={() => void whenSaved(() => setIsPreview(true))}
                />
              </div>
            )}
            <MenuItem
              variant="danger"
              icon={<Icon icon={DeleteOutline} />}
              label={t("proposals.editor.delete")}
              onClick={() => setIsDeleting(true)}
            />
          </MenuContent>
        </Menu>
      </Bar>
      <ContentWrapper>
        <div className="flex flex-col gap-4 px-page-x py-6">
          <SaveProblem draft={draft} />
          {isPreview ? (
            <EditorPreview
              page={proposal.page}
              onClose={() => {
                setIsPreview(false);
                keepFocus(findTitle);
              }}
            />
          ) : (
            <Writing
              draft={draft}
              deal={deal}
              workspaceSlug={workspaceSlug}
              missingRef={missingRef}
              isSideOpen={isSideOpen}
              onSideOpen={setIsSideOpen}
            />
          )}
        </div>
      </ContentWrapper>
      <ConfirmDialog
        isOpen={isDeleting}
        title={t("proposals.editor.delete_title")}
        content={t("proposals.editor.delete_text")}
        primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("proposals.editor.delete") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setIsDeleting(false)}
        handleSubmit={handleDelete}
      />
    </>
  );
}

/** A version that went out, or a draft someone can only read. */
const ReadingView = observer(function ReadingView(props: Omit<TViewProps, "onSaved" | "onReload" | "onSend">) {
  const { workspaceSlug, proposal, deal } = props;
  // hooks
  const { data: list } = useDealProposals(workspaceSlug, proposal.deal_id);
  const newVersion = useNewVersion(workspaceSlug, proposal.deal_id);
  const pdf = useProposalPdf(proposal, () => proposalService.pdf(workspaceSlug, proposal.id));
  const formatDay = useDay();
  const { t } = useTranslation();
  // derived values
  const isDraft = proposal.state === "draft";
  const canMakeNew = proposal.can_edit && !isDraft && deal?.state === "open" && list?.has_draft === false;

  return (
    <>
      <Bar workspaceSlug={workspaceSlug} proposal={proposal} deal={deal}>
        <ProposalStateBadge state={proposal.state} />
        {!isDraft && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={DownloadOutline} />}
            label={t("proposals.team.download")}
            loading={pdf.isLoading}
            onClick={() => void pdf.download()}
          />
        )}
      </Bar>
      <ContentWrapper>
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-page-x py-6 md:px-0">
          <Banner
            size="md"
            variant="info"
            placement="inline"
            title={
              proposal.sent_at
                ? t("proposals.editor.sent_on", { date: formatDay(dayOf(proposal.sent_at)) })
                : t("proposals.editor.reading_only")
            }
            actions={
              canMakeNew && (
                <Button
                  variant="secondary"
                  size="sm"
                  stretch="auto"
                  label={t("proposals.team.new_version")}
                  loading={newVersion.isMaking}
                  onClick={() => void newVersion.make()}
                />
              )
            }
          />
          {proposal.answer && (
            <section
              aria-label={t("proposals.team.facts")}
              className="rounded-lg border border-subtle bg-surface-1 p-4 sm:p-5"
            >
              <AnswerFacts workspaceSlug={workspaceSlug} proposal={proposal} />
            </section>
          )}
          <PageAsClient page={proposal.page} />
        </div>
      </ContentWrapper>
    </>
  );
});

type Props = { workspaceSlug: string; dealId: string; proposalId: string };

/** One version of a proposal: a draft to write, or what the client got. */
export const ProposalEditorPage = observer(function ProposalEditorPage(props: Props) {
  const { workspaceSlug, dealId, proposalId } = props;
  // states
  const [isSending, setIsSending] = useState(false);
  // router
  const router = useAppRouter();
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { data, error, mutate, canSee, isMissing } = useProposal(workspaceSlug, proposalId, true);
  const { data: deal } = useDeal(workspaceSlug, dealId);
  const { t } = useTranslation();
  // An address with another deal in it leads nowhere
  const proposal = data?.deal_id === dealId ? data : undefined;
  const isGone = isMissing || (data !== undefined && !proposal);

  const handleSaved = useCallback((saved: TProposal): void => void mutate(saved, { revalidate: false }), [mutate]);
  /** Straight from the server: SWR hands back the old one when that fails, and then their text would be gone. */
  const handleReload = useCallback(async (): Promise<TProposal> => {
    const theirs = await proposalService.proposal(workspaceSlug, proposalId);
    handleSaved(theirs);
    return theirs;
  }, [workspaceSlug, proposalId, handleSaved]);

  if (workspaceUserInfo && !canSee) return <NotAuthorizedView section="general" />;

  const renderView = () => {
    if (isGone)
      return (
        <div className="flex size-full items-center justify-center px-4">
          <EmptyStateDetailed
            align="center"
            assetKey="invalid-link"
            title={t("proposals.editor.missing_page_title")}
            description={t("proposals.editor.missing_page_text")}
            actions={[
              {
                label: t("proposals.editor.to_deals"),
                variant: "primary",
                onClick: () => router.push(`/${workspaceSlug}/deals/`),
              },
            ]}
          />
        </div>
      );
    if (!proposal)
      return (
        <ContentWrapper>
          <div className="mx-auto w-full max-w-3xl px-page-x py-6">
            {error ? (
              <PortalLoadError onRetry={() => void mutate()} />
            ) : (
              <Loader className="flex flex-col gap-6">
                <Loader.Item height="36px" width="60%" />
                <Loader.Item height="120px" width="100%" />
                <Loader.Item height="120px" width="100%" />
                <Loader.Item height="120px" width="100%" />
              </Loader>
            )}
          </div>
        </ContentWrapper>
      );
    if (proposal.state === "draft" && proposal.can_edit)
      return (
        <DraftView
          workspaceSlug={workspaceSlug}
          proposal={proposal}
          deal={deal}
          onSaved={handleSaved}
          onReload={handleReload}
          onSend={() => setIsSending(true)}
        />
      );
    return <ReadingView workspaceSlug={workspaceSlug} proposal={proposal} deal={deal} />;
  };

  return (
    <>
      <PageHead title={proposal?.title || t("proposals.proposal")} />
      {renderView()}
      {/* Out here, because the draft it sends is gone from the page before its last screen */}
      {proposal?.can_edit && (
        <SendWizard
          workspaceSlug={workspaceSlug}
          proposalId={proposal.id}
          peoplePath={deal?.client.can_open ? getPeoplePath(workspaceSlug, deal.client.id) : undefined}
          isOpen={isSending}
          onClose={() => setIsSending(false)}
          onDone={() => router.push(getDealProposalsPath(workspaceSlug, dealId))}
          // Saving came between the button and the guide, so the guide doesn't know where the focus was
          onClosed={() => requestAnimationFrame(() => document.getElementById(SEND_ID)?.focus())}
        />
      )}
    </>
  );
});
