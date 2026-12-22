/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import useSWR from "swr";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  BuildingOutline,
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  ShowOutline,
} from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TClientWorkItem } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { ListItem } from "@/components/core/list";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useClients } from "@/hooks/use-clients";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { ClientStatusBadge } from "../common/status-badge";
import { PortalListLoader, PortalLoadError } from "../portal/load-states";
import { ClientModal } from "./client-modal";
import { ClientPeople } from "./client-people";
import { showErrorToast } from "./helper";
import { InviteClientModal } from "./invite-modal";

const clientsService = new ClientsService();

function ClientSection(props: { title: string; description: string; control?: ReactNode; children: ReactNode }) {
  const { title, description, control, children } = props;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-h5-medium text-primary">{title}</h2>
          <p className="text-body-xs-regular text-tertiary">{description}</p>
        </div>
        {control}
      </div>
      {children}
    </section>
  );
}

function ClientWorkItemRow(props: { workspaceSlug: string; item: TClientWorkItem }) {
  const { workspaceSlug, item } = props;
  // refs
  const rowRef = useRef<HTMLDivElement>(null);
  // plane hooks
  const { t } = useTranslation();

  return (
    <ListItem
      parentRef={rowRef}
      title={item.name}
      itemLink={`/${workspaceSlug}/browse/${item.key}/`}
      prependTitleElement={<span className="text-caption-md-regular whitespace-nowrap text-tertiary">{item.key}</span>}
      className="!min-h-11 !flex-row !gap-3 !px-3 !py-0"
      actionItemContainerClassName="!w-auto !flex-nowrap"
      actionableItems={
        <>
          {item.is_request && (
            <span className="hidden sm:flex">
              <Badge variant="neutral" size="sm" label={t("client_portal.item.request")} />
            </span>
          )}
          <ClientStatusBadge status={item.status} audience="team" />
        </>
      }
    />
  );
}

export const ClientDetail = observer(function ClientDetail(props: { workspaceSlug: string; clientId: string }) {
  const { workspaceSlug, clientId } = props;
  // states
  const [openModal, setOpenModal] = useState<"edit" | "invite" | "delete" | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // router
  const router = useAppRouter();
  // store hooks
  const { getProjectById } = useProject();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  // hooks
  const { data: clients, error, mutate } = useClients(workspaceSlug);
  const client = clients?.find((row) => row.id === clientId);
  const {
    data: items,
    error: itemsError,
    mutate: mutateItems,
  } = useSWR(client ? `CLIENT_ITEMS_${clientId}` : null, () => clientsService.clientItems(workspaceSlug, clientId));
  const { t } = useTranslation();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const canView = isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE);

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const closeModal = () => setOpenModal(null);
  const handleSaved = () => {
    void mutate();
    void mutateItems();
    closeModal();
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await clientsService.deleteClient(workspaceSlug, clientId);
      router.push(`/${workspaceSlug}/clients/`);
      void mutate();
    } catch (e) {
      showErrorToast(t("client_portal.clients.not_deleted"), e, t("client_portal.common.try_again"));
      setIsDeleting(false);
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
          <InviteClientModal
            workspaceSlug={workspaceSlug}
            client={client}
            isOpen={openModal === "invite"}
            onClose={closeModal}
            onSaved={handleSaved}
          />
          <ConfirmDialog
            isOpen={openModal === "delete"}
            handleClose={closeModal}
            handleSubmit={handleDelete}
            isSubmitting={isDeleting}
            title={t("client_portal.clients.delete_title", { name: client.name })}
            content={t("client_portal.clients.delete_description")}
            primaryButtonText={{
              loading: t("client_portal.common.removing"),
              default: t("client_portal.clients.delete"),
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
              {client && isAdmin && (
                <>
                  <Button
                    variant="secondary"
                    size="md"
                    stretch="auto"
                    nativeButton={false}
                    icon={<Icon icon={ShowOutline} />}
                    label={t("client_portal.preview.open")}
                    render={<Link href={`/portal/${workspaceSlug}/?preview=${client.id}`} />}
                  />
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
        <div className="mx-auto flex w-full max-w-[900px] flex-col gap-10 px-page-x py-8">
          {client ? (
            <>
              <ClientSection
                title={t("client_portal.people.title")}
                description={t("client_portal.people.description")}
                control={
                  isAdmin && (
                    <Button
                      variant="primary"
                      size="md"
                      stretch="auto"
                      label={t("client_portal.people.invite")}
                      onClick={() => setOpenModal("invite")}
                    />
                  )
                }
              >
                {client.contacts.length > 0 ? (
                  <ClientPeople
                    workspaceSlug={workspaceSlug}
                    client={client}
                    isAdmin={isAdmin}
                    onChange={() => void mutate()}
                  />
                ) : (
                  <EmptyStateCompact
                    assetKey="members"
                    title={t("client_portal.people.empty_title")}
                    description={t("client_portal.people.empty_description")}
                    rootClassName="rounded-lg border border-subtle py-8"
                  />
                )}
              </ClientSection>
              <ClientSection
                title={t("client_portal.clients.projects")}
                description={t("client_portal.clients.projects_description")}
                control={
                  isAdmin && (
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("client_portal.clients.change_projects")}
                      onClick={() => setOpenModal("edit")}
                    />
                  )
                }
              >
                <div className="flex flex-wrap gap-2">
                  {client.project_ids.length > 0 ? (
                    client.project_ids.map((id) => (
                      <Badge
                        key={id}
                        variant="neutral"
                        size="md"
                        label={
                          id === client.request_project_id
                            ? t("client_portal.clients.gets_requests", { project: getProjectById(id)?.name ?? "…" })
                            : (getProjectById(id)?.name ?? "…")
                        }
                      />
                    ))
                  ) : (
                    <span className="text-body-xs-regular text-tertiary">
                      {t("client_portal.clients.no_projects_description")}
                    </span>
                  )}
                </div>
              </ClientSection>
              <ClientSection
                title={t("client_portal.clients.work")}
                description={t("client_portal.clients.work_description")}
              >
                {items ? (
                  items.length > 0 ? (
                    <div className="overflow-hidden rounded-lg border border-subtle [&>div:last-child>div]:border-b-0">
                      {items.map((item) => (
                        <ClientWorkItemRow key={item.id} workspaceSlug={workspaceSlug} item={item} />
                      ))}
                    </div>
                  ) : (
                    <EmptyStateCompact
                      assetKey="work-item"
                      title={t("client_portal.clients.work_empty_title")}
                      description={t("client_portal.clients.work_empty_description")}
                      rootClassName="rounded-lg border border-subtle py-8"
                    />
                  )
                ) : itemsError ? (
                  <PortalLoadError onRetry={() => void mutateItems()} />
                ) : (
                  <PortalListLoader />
                )}
              </ClientSection>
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
