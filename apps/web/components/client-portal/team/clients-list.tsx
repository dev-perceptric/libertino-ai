/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { BuildingOutline } from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TClientStage } from "@plane/types";
import { renderFormattedDate } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { WorkspaceLogo } from "@/components/workspace/logo";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useClients } from "@/hooks/use-clients";
// local imports
import { PortalListLoader, PortalLoadError } from "../portal/load-states";
import { NewClientWizard } from "./new-client-wizard";

const STAGES: readonly TClientStage[] = ["lead", "client", "past"];
const EVERYONE = "all";
const SHOWN = ["active", "archived"] as const;
type TShown = (typeof SHOWN)[number];

export const ClientsList = observer(function ClientsList(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [shown, setShown] = useState<TShown>("active");
  const [stage, setStage] = useState<TClientStage | undefined>();
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { getProjectById } = useProject();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  // hooks
  const { data: clients, error, mutate } = useClients(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const canView = isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE);

  const hasArchived = clients?.some((client) => client.archived_at);
  const isArchivedShown = hasArchived && shown === "archived";
  const inTab = clients?.filter((client) => !!client.archived_at === !!isArchivedShown) ?? [];
  // Without leads and past clients there's nothing to choose
  const hasStages = clients?.some((client) => client.stage !== "client");
  const shownClients = inTab.filter((client) => !hasStages || !stage || client.stage === stage);

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const getPeopleText = (count: { joined: number; invited: number; saved: number }) => {
    if (count.invited > 0) return t("client_portal.clients.people_with_invited", count);
    if (count.joined === 0 && count.saved > 0) return t("documents.people.not_invited_count", { count: count.saved });
    return t("client_portal.clients.people_count", { count: count.joined });
  };

  const columns: DataTableColumn<TClientCompany>[] = [
    {
      key: "name",
      content: t("client_portal.clients.client"),
      tdRender: (client) => (
        <Link
          href={`/${workspaceSlug}/clients/${client.id}/`}
          className="flex min-w-40 items-center gap-2 text-body-xs-medium text-primary hover:underline"
        >
          <WorkspaceLogo logo={undefined} name={client.name} classNames="size-5 text-caption-md-medium" />
          <span className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2">
            <span className="max-w-56 truncate sm:max-w-72">{client.name}</span>
            {client.stage !== "client" && (
              <Badge variant="neutral" size="sm" label={t(`contacts.stages.${client.stage}`)} />
            )}
            {!client.archived_at && client.new_requests > 0 && (
              <Badge
                variant="warning"
                size="sm"
                label={t("client_portal.clients.new_requests", { count: client.new_requests })}
              />
            )}
          </span>
        </Link>
      ),
    },
    {
      key: "people",
      content: t("client_portal.people.title"),
      tdRender: (client) => {
        const joined = client.contacts.filter((contact) => contact.joined_at).length;
        const invited = client.contacts.filter((contact) => contact.invited_at && !contact.joined_at).length;
        const saved = client.contacts.length - joined - invited;
        return <span className="text-body-xs-regular text-secondary">{getPeopleText({ joined, invited, saved })}</span>;
      },
    },
    {
      key: "projects",
      content: t("client_portal.clients.projects"),
      tdRender: (client) => (
        <span className="block max-w-80 truncate text-body-xs-regular text-secondary">
          {client.project_ids
            .map((id) => getProjectById(id)?.name)
            .filter(Boolean)
            .join(", ") || t("client_portal.clients.no_projects")}
        </span>
      ),
    },
    {
      key: "added",
      content: t("client_portal.clients.added"),
      tdRender: (client) => (
        <span className="text-body-xs-regular text-secondary">{renderFormattedDate(client.created_at)}</span>
      ),
    },
  ];

  return (
    <>
      <PageHead
        title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("client_portal.clients.title")}` : undefined}
      />
      <NewClientWizard
        workspaceSlug={workspaceSlug}
        clients={clients ?? []}
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
        onSaved={() => void mutate()}
      />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("client_portal.clients.title")}
                      icon={<BuildingOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {isAdmin && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("client_portal.clients.invite")}
                  onClick={() => setIsWizardOpen(true)}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        {clients && clients.length === 0 ? (
          <EmptyStateDetailed
            align="center"
            assetKey="customer"
            title={t("client_portal.clients.empty_title")}
            description={t("client_portal.clients.empty_description")}
            actions={
              isAdmin
                ? [
                    {
                      label: t("client_portal.clients.invite"),
                      variant: "primary",
                      onClick: () => setIsWizardOpen(true),
                    },
                  ]
                : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-4 px-page-x py-6">
            {hasStages && (
              <span className="self-start">
                <SelectField
                  variant="pill"
                  size="md"
                  aria-label={t("contacts.client.stage")}
                  options={[
                    { value: EVERYONE, label: t("time.report.all_clients") },
                    ...STAGES.map((value) => ({ value, label: t(`contacts.filter.${value}`) })),
                  ]}
                  value={stage ?? EVERYONE}
                  onValueChange={(value) => setStage(STAGES.find((one) => one === value))}
                />
              </span>
            )}
            {hasArchived && (
              <Tabs variant="contained" value={shown} onValueChange={(value) => setShown(value as TShown)}>
                <TabsList aria-label={t("project_closing.archive_client.filter")}>
                  {SHOWN.map((value) => (
                    <Tab key={value} value={value} label={t(`project_closing.archive_client.${value}`)} />
                  ))}
                </TabsList>
              </Tabs>
            )}
            {clients ? (
              shownClients.length > 0 ? (
                <DataTable<TClientCompany> columns={columns} data={shownClients} keyExtractor={(client) => client.id} />
              ) : (
                <p className="text-body-sm-regular text-tertiary">
                  {t(inTab.length ? "contacts.client.none_in_stage" : "project_closing.archive_client.none_active")}
                </p>
              )
            ) : error ? (
              <PortalLoadError onRetry={() => void mutate()} />
            ) : (
              <PortalListLoader />
            )}
          </div>
        )}
      </ContentWrapper>
    </>
  );
});
