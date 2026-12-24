/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import {
  ArchiveOutline,
  BuildingOutline,
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  BillingsOutline,
  RestoreOutline,
  ShowOutline,
} from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TDeleteRefusal } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { CatchUpButton } from "@/components/ai/catch-up-button";
import { useMoney } from "@/components/budgets/helper";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { ClientExpenses } from "@/components/expenses/client-expenses";
import { ClientProposals } from "@/components/proposals/team/client-proposals";
import { getRefusalText } from "@/components/project-closing/refusal";
import { ContactDialog } from "@/components/contacts/contact-dialog";
import { ClientReportsTab } from "@/components/client-reports/client-tab";
import { Timeline } from "@/components/team-notes/timeline";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useCanMakeClientReports } from "@/hooks/use-client-reports";
import { useClients } from "@/hooks/use-clients";
import { useCanSeeDeals } from "@/hooks/use-deals";
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { useIsModuleOn } from "@/hooks/use-modules";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { ClientFilesTable } from "../common/files-table";
import { PortalListLoader, PortalLoadError } from "../portal/load-states";
import { BudgetOffer } from "./budget-offer";
import { ClientBilling } from "./client-billing";
import { ClientBudgets } from "./client-budgets";
import { ClientDeals } from "./client-deals";
import { ClientDetails } from "./client-details";
import { ClientHeaderNumbers, useClientSummary } from "./client-header-numbers";
import { ClientModal } from "./client-modal";
import { ClientPeople } from "./client-people";
import { ClientWork } from "./client-work";
import { showErrorToast } from "./helper";
import { InviteWizard } from "./invite-wizard";

const clientsService = new ClientsService();

/** In the order of the page. The ones about money only show to people who see amounts. */
const TABS = [
  "overview",
  "requests",
  "deals",
  "proposals",
  "budgets",
  "expenses",
  "billing",
  "reports",
  "files",
  "people",
  "details",
] as const;
type TClientTab = (typeof TABS)[number];

const TAB_LABELS: Readonly<Record<TClientTab, string>> = {
  overview: "contacts.client.tabs.overview",
  requests: "client_portal.requests.title",
  deals: "deals.title",
  proposals: "proposals.title",
  budgets: "budgets.title",
  expenses: "expenses.title",
  billing: "billing_settings.client.tab",
  reports: "client_reports.title",
  files: "client_portal.files.title",
  people: "client_portal.people.title",
  details: "contacts.client.tabs.details",
};

const ClientFiles = observer(function ClientFiles(props: { workspaceSlug: string; clientId: string }) {
  const { workspaceSlug, clientId } = props;
  // store hooks
  const { currentWorkspace } = useWorkspace();
  // hooks
  const {
    data: files,
    error,
    mutate,
  } = useSWR(`CLIENT_FILES_${clientId}`, () => clientsService.clientFiles(workspaceSlug, clientId));
  const { t } = useTranslation();

  if (!files) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  if (files.length === 0)
    return (
      <EmptyStateCompact
        assetKey="project"
        title={t("client_portal.files.empty_title")}
        description={t("client_portal.clients.files_empty_description")}
        rootClassName="rounded-lg border border-subtle py-8"
      />
    );

  return (
    <ClientFilesTable
      files={files}
      teamName={currentWorkspace?.name ?? ""}
      getFileUrl={(url) => getFileURL(url) ?? ""}
      getItemHref={(file) => `/${workspaceSlug}/browse/${file.item_key}/`}
    />
  );
});

export const ClientDetail = observer(function ClientDetail(props: { workspaceSlug: string; clientId: string }) {
  const { workspaceSlug, clientId } = props;
  // states
  const [openModal, setOpenModal] = useState<"edit" | "invite" | "delete" | "refused" | "archive" | null>(null);
  const [refusal, setRefusal] = useState<TDeleteRefusal>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAddingContact, setIsAddingContact] = useState(false);
  const [isAddingExpense, setIsAddingExpense] = useState(false);
  // router
  const router = useAppRouter();
  // The tab is part of the address, so a link can point to it
  const search = useSearchParams();
  // An answer about this client links to making a report of it
  const isMakingReport = search.get("make") === "report";
  const asked = isMakingReport ? "reports" : search.get("tab");
  // store hooks
  const { getProjectById } = useProject();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  // hooks
  const { data: clients, error, mutate } = useClients(workspaceSlug);
  const { canView: hasBilling } = useInvoiceAccess(workspaceSlug);
  const { data: summary } = useClientSummary(workspaceSlug, clientId);
  const formatMoney = useMoney();
  const { mutate: mutateKey } = useSWRConfig();
  const client = clients?.find((row) => row.id === clientId);
  const { t } = useTranslation();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const canView = isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE);

  const { seesSome, seesAll } = useMoneyAccess(workspaceSlug);
  const canSeeDeals = useCanSeeDeals(workspaceSlug);
  const canMakeReports = useCanMakeClientReports(workspaceSlug);
  const isBudgetsOn = useIsModuleOn(workspaceSlug, "budgets");
  // Admins have "Add a person", which also invites
  const canAddContacts = seesSome && !isAdmin;
  const isHidden: Partial<Record<TClientTab, boolean>> = {
    overview: !seesSome,
    deals: !canSeeDeals,
    proposals: !canSeeDeals,
    budgets: !seesSome || !isBudgetsOn,
    expenses: !isBudgetsOn,
    billing: !hasBilling,
    reports: !canMakeReports,
    details: !seesSome,
  };
  const tabs = TABS.filter((value) => !isHidden[value]);
  const tab = tabs.find((value) => value === asked) ?? tabs[0] ?? "requests";
  const setTab = (next: TClientTab): void => router.replace(`/${workspaceSlug}/clients/${clientId}/?tab=${next}`);

  const isArchived = !!client?.archived_at;
  const unpaid = summary?.unpaid?.map(({ amount, currency }) => formatMoney(amount, currency)).join(" + ");
  const isLead = client?.stage === "lead";
  const isNobodyInvited = client?.contacts.every(({ invited_at, joined_at }) => !invited_at && !joined_at);
  const projectNames = client?.project_ids.map((id) => getProjectById(id)?.name).filter(Boolean) ?? [];

  const hasWork = !isLead || projectNames.length > 0;

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const closeModal = () => setOpenModal(null);
  const refresh = () => {
    void mutate();
    void mutateKey(`CLIENT_ITEMS_${clientId}`);
  };

  // Shows the answer right away, then loads the list again: two changes at once can answer in any order
  const handleClientChange = (updated: TClientCompany) =>
    void mutate((current) => current?.map((row) => (row.id === updated.id ? updated : row)));

  const handleSaved = () => {
    refresh();
    closeModal();
  };

  const handleDelete = async () => {
    setIsSubmitting(true);
    try {
      await clientsService.deleteClient(workspaceSlug, clientId);
      router.push(`/${workspaceSlug}/clients/`);
      void mutate();
    } catch (e) {
      const reason = (e as TDeleteRefusal | undefined) ?? {};
      if (reason.blocked_by && isArchived) {
        closeModal();
        setToast({
          type: "info",
          title: t("project_closing.archive_client.refused_title"),
          message: getRefusalText(t, "archive_client", reason, true),
        });
      } else if (reason.blocked_by) {
        setRefusal(reason);
        setOpenModal("refused");
      } else showErrorToast(t("client_portal.clients.not_deleted"), e, t("client_portal.common.try_again"));
    }
    setIsSubmitting(false);
  };

  const handleArchive = async () => {
    setIsSubmitting(true);
    try {
      await clientsService.archiveClient(workspaceSlug, clientId);
      await mutate();
      setToast({
        type: "success",
        title: t("project_closing.archive_client.done_title"),
        message: t("project_closing.archive_client.done", { client: client?.name }),
      });
      closeModal();
    } catch (e) {
      showErrorToast(t("project_closing.archive_client.failed"), e, t("client_portal.common.try_again"));
    }
    setIsSubmitting(false);
  };

  const handleBringBack = async () => {
    try {
      await clientsService.bringBackClient(workspaceSlug, clientId);
      await mutate();
      setToast({
        type: "success",
        title: t("project_closing.archive_client.brought_back_title"),
        message: t("project_closing.archive_client.brought_back", { client: client?.name }),
      });
    } catch (e) {
      showErrorToast(t("project_closing.archive_client.bring_back_failed"), e, t("client_portal.common.try_again"));
    }
  };

  return (
    <>
      <PageHead title={client?.name} />
      {client && (
        <>
          <ClientModal
            workspaceSlug={workspaceSlug}
            client={client}
            isOpen={openModal === "edit"}
            onClose={closeModal}
            onSaved={handleSaved}
          />
          <InviteWizard
            workspaceSlug={workspaceSlug}
            client={client}
            isOpen={openModal === "invite"}
            onClose={closeModal}
            onSaved={handleClientChange}
          />
          <ContactDialog
            workspaceSlug={workspaceSlug}
            companyId={client.id}
            isOpen={isAddingContact}
            onClose={() => setIsAddingContact(false)}
          />
          <ConfirmDialog
            isOpen={openModal === "delete"}
            handleClose={closeModal}
            handleSubmit={handleDelete}
            isSubmitting={isSubmitting}
            title={t("client_portal.clients.delete_title", { name: client.name })}
            content={t("client_portal.clients.delete_description")}
            primaryButtonText={{
              loading: t("client_portal.common.removing"),
              default: t("client_portal.clients.delete"),
            }}
          />
          <ConfirmDialog
            variant="primary"
            isOpen={openModal === "refused"}
            handleClose={closeModal}
            handleSubmit={() => (isArchived ? closeModal() : setOpenModal("archive"))}
            isSubmitting={false}
            title={t("project_closing.archive_client.refused_title")}
            content={getRefusalText(t, "archive_client", refusal, false)}
            primaryButtonText={{ default: t("project_closing.archive_client.action") }}
          />
          <ConfirmDialog
            variant="primary"
            isOpen={openModal === "archive"}
            handleClose={closeModal}
            handleSubmit={handleArchive}
            isSubmitting={isSubmitting}
            title={t("project_closing.archive_client.title", { client: client.name })}
            content={[
              t("project_closing.archive_client.description"),
              ...(unpaid ? [t("project_closing.archive_client.unpaid", { amount: unpaid })] : []),
            ].join(" ")}
            primaryButtonText={{
              loading: t("project_closing.archive_client.submit"),
              default: t("project_closing.archive_client.submit"),
            }}
          />
        </>
      )}
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      href={`/${workspaceSlug}/clients/`}
                      label={t("client_portal.clients.title")}
                      icon={<BuildingOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                <Breadcrumbs.Item component={<BreadcrumbLink label={client?.name ?? "…"} isLast />} />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {client && (
                <CatchUpButton
                  workspaceSlug={workspaceSlug}
                  recordType="client"
                  recordId={client.id}
                  name={client.name}
                />
              )}
              {client && isAdmin && (
                <>
                  {!isArchived && !isLead && (
                    <>
                      <span className="hidden sm:block">
                        <Button
                          variant="secondary"
                          size="md"
                          stretch="auto"
                          nativeButton={false}
                          icon={<Icon icon={ShowOutline} />}
                          label={t("client_portal.preview.open")}
                          render={<Link href={`/portal/${workspaceSlug}/?preview=${client.id}`} />}
                        />
                      </span>
                      <span className="sm:hidden">
                        <IconButton
                          variant="secondary"
                          size="md"
                          nativeButton={false}
                          aria-label={t("client_portal.preview.open")}
                          icon={<Icon icon={ShowOutline} />}
                          render={<Link href={`/portal/${workspaceSlug}/?preview=${client.id}`} />}
                        />
                      </span>
                    </>
                  )}
                  <Menu>
                    <MenuTrigger
                      render={
                        <IconButton
                          variant="secondary"
                          size="md"
                          aria-label={t("aria_labels.common.more_actions")}
                          icon={<Icon icon={MoreHorizontalOutline} />}
                        />
                      }
                    />
                    <MenuContent side="bottom" align="end">
                      <MenuItem
                        icon={<Icon icon={EditOutline} />}
                        label={t("client_portal.clients.edit")}
                        onClick={() => setOpenModal("edit")}
                      />
                      {isBudgetsOn && !isArchived && (
                        <MenuItem
                          icon={<Icon icon={BillingsOutline} />}
                          label={t("expenses.add")}
                          onClick={() => {
                            setTab("expenses");
                            setIsAddingExpense(true);
                          }}
                        />
                      )}
                      {isArchived ? (
                        <MenuItem
                          icon={<Icon icon={RestoreOutline} />}
                          label={t("project_closing.archive_client.bring_back")}
                          onClick={() => void handleBringBack()}
                        />
                      ) : (
                        <MenuItem
                          icon={<Icon icon={ArchiveOutline} />}
                          label={t("project_closing.archive_client.action")}
                          onClick={() => setOpenModal("archive")}
                        />
                      )}
                      <MenuSeparator />
                      <MenuItem
                        variant="danger"
                        icon={<Icon icon={DeleteOutline} />}
                        label={t("client_portal.clients.delete")}
                        onClick={() => setOpenModal("delete")}
                      />
                    </MenuContent>
                  </Menu>
                </>
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="mx-auto flex w-full max-w-[900px] flex-col gap-5 px-page-x py-8">
          {client ? (
            <>
              {isArchived && (
                <Banner
                  placement="inline"
                  variant="neutral"
                  description={t("project_closing.archive_client.note")}
                  actions={
                    isAdmin ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        stretch="auto"
                        label={t("project_closing.archive_client.bring_back")}
                        onClick={() => void handleBringBack()}
                      />
                    ) : undefined
                  }
                />
              )}
              <div className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 className="min-w-0 text-h4-semibold break-words text-primary">{client.name}</h2>
                  {client.stage !== "client" && (
                    <Badge variant="neutral" size="sm" label={t(`contacts.stages.${client.stage}`)} />
                  )}
                </span>
                {/* Sharing work starts once they said yes */}
                {hasWork && (
                  <>
                    <p className="text-body-xs-regular text-tertiary">
                      {projectNames.length > 0
                        ? `${t("client_portal.clients.projects")}: ${projectNames.join(", ")}`
                        : t("client_portal.clients.no_projects_description")}
                    </p>
                    <ClientHeaderNumbers
                      workspaceSlug={workspaceSlug}
                      clientId={clientId}
                      onRequests={() => setTab("requests")}
                      onBudgets={isHidden.budgets ? undefined : () => setTab("budgets")}
                      onBilling={isHidden.billing ? undefined : () => setTab("billing")}
                    />
                  </>
                )}
              </div>
              <BudgetOffer workspaceSlug={workspaceSlug} client={client} onCreated={() => void mutate()} />
              <Tabs variant="underline" value={tab} onValueChange={(value) => setTab(value as TClientTab)}>
                <TabsList aria-label={client.name}>
                  {tabs.map((value) => (
                    <Tab key={value} value={value} label={t(TAB_LABELS[value])} />
                  ))}
                </TabsList>
                {!isHidden.overview && (
                  // A note that isn't saved yet waits there while someone looks at another tab
                  <TabsPanel value="overview" keepMounted>
                    <div className="pt-5">
                      <Timeline
                        workspaceSlug={workspaceSlug}
                        subject={{ type: "clients", id: clientId }}
                        canWrite={!isArchived}
                      />
                    </div>
                  </TabsPanel>
                )}
                {!isHidden.deals && (
                  <TabsPanel value="deals">
                    <div className="pt-5">
                      <ClientDeals workspaceSlug={workspaceSlug} client={client} />
                    </div>
                  </TabsPanel>
                )}
                {!isHidden.proposals && (
                  <TabsPanel value="proposals">
                    <div className="pt-5">
                      <ClientProposals workspaceSlug={workspaceSlug} clientId={clientId} />
                    </div>
                  </TabsPanel>
                )}
                {!isHidden.budgets && (
                  <TabsPanel value="budgets">
                    <div className="pt-5">
                      <ClientBudgets workspaceSlug={workspaceSlug} clientId={clientId} />
                    </div>
                  </TabsPanel>
                )}
                {!isHidden.details && (
                  <TabsPanel value="details">
                    <div className="pt-5">
                      <ClientDetails
                        key={client.id}
                        workspaceSlug={workspaceSlug}
                        client={client}
                        canEdit={seesAll}
                        onChange={handleClientChange}
                        onEditTerms={isAdmin ? () => setOpenModal("edit") : undefined}
                      />
                    </div>
                  </TabsPanel>
                )}
                <TabsPanel value="requests">
                  <div className="pt-5">
                    <ClientWork workspaceSlug={workspaceSlug} client={client} />
                  </div>
                </TabsPanel>
                <TabsPanel value="files">
                  <div className="pt-5">
                    <ClientFiles workspaceSlug={workspaceSlug} clientId={clientId} />
                  </div>
                </TabsPanel>
                {isBudgetsOn && (
                  <TabsPanel value="expenses">
                    <div className="pt-5">
                      <ClientExpenses
                        workspaceSlug={workspaceSlug}
                        clientId={clientId}
                        canAdd={!isArchived}
                        isAdding={isAddingExpense}
                        onAdd={() => setIsAddingExpense(true)}
                        onClose={() => setIsAddingExpense(false)}
                      />
                    </div>
                  </TabsPanel>
                )}
                <TabsPanel value="people">
                  <div className="flex flex-col gap-4 pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="min-w-0 flex-1 basis-64 text-body-xs-regular text-tertiary">
                        {client.contacts.length > 0 && isNobodyInvited
                          ? t("contacts.client.nobody_invited")
                          : t("documents.people.description")}
                      </p>
                      {!isArchived && (
                        <span className="flex flex-wrap gap-2">
                          {canAddContacts && (
                            <Button
                              variant="secondary"
                              size="md"
                              stretch="auto"
                              label={t("contacts.add")}
                              onClick={() => setIsAddingContact(true)}
                            />
                          )}
                          {isAdmin && (
                            <Button
                              variant="primary"
                              size="md"
                              stretch="auto"
                              label={t("documents.people.add")}
                              onClick={() => setOpenModal("invite")}
                            />
                          )}
                        </span>
                      )}
                    </div>
                    {client.contacts.length > 0 ? (
                      <ClientPeople
                        workspaceSlug={workspaceSlug}
                        client={client}
                        isAdmin={isAdmin}
                        onChange={handleClientChange}
                      />
                    ) : (
                      <EmptyStateCompact
                        assetKey="members"
                        title={t("client_portal.people.empty_title")}
                        description={t("client_portal.people.empty_description")}
                        rootClassName="rounded-lg border border-subtle py-8"
                      />
                    )}
                  </div>
                </TabsPanel>
                {!isHidden.reports && (
                  <TabsPanel value="reports">
                    <div className="pt-5">
                      <ClientReportsTab
                        workspaceSlug={workspaceSlug}
                        clientId={clientId}
                        isAdmin={isAdmin}
                        isMaking={isMakingReport}
                        onMake={(isOpen) =>
                          router.replace(
                            `/${workspaceSlug}/clients/${clientId}/?${isOpen ? "make=report" : "tab=reports"}`
                          )
                        }
                      />
                    </div>
                  </TabsPanel>
                )}
                {!isHidden.billing && (
                  <TabsPanel value="billing">
                    <div className="pt-5">
                      <ClientBilling
                        workspaceSlug={workspaceSlug}
                        client={client}
                        onGoToPeople={() => setTab("people")}
                      />
                    </div>
                  </TabsPanel>
                )}
              </Tabs>
            </>
          ) : clients ? (
            <EmptyStateCompact
              assetKey="customer"
              title={t("client_portal.clients.not_found_title")}
              description={t("client_portal.clients.not_found_description")}
              rootClassName="py-10"
            />
          ) : error ? (
            <PortalLoadError onRetry={() => void mutate()} />
          ) : (
            <PortalListLoader />
          )}
        </div>
      </ContentWrapper>
    </>
  );
});
