/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import { ReceiptOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceState } from "@plane/types";
// components
import { SetupWizard } from "@/components/billing-settings/setup-wizard";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useBillingSettings } from "@/hooks/use-billing";
import { useClients } from "@/hooks/use-clients";
import useDebounce from "@/hooks/use-debounce";
import { useInvoiceAccess, useInvoices } from "@/hooks/use-invoices";
// local imports
import { InvoiceTable } from "./invoice-table";
import { NewInvoiceWizard } from "./new-invoice-wizard";
import { ReadyTab } from "./ready-tab";

const ALL = "all";
const SEARCH_DELAY_MS = 300;
const STATES: (TInvoiceState | "overdue")[] = [
  "draft",
  "scheduled",
  "sent",
  "overdue",
  "partly_paid",
  "paid",
  "credited",
];

function AllTab(props: { workspaceSlug: string; onNew: () => void }) {
  const { workspaceSlug, onNew } = props;
  // router
  const asked = useSearchParams().get("state");
  // states
  // A link, such as the one to late invoices, can pick one
  const [state, setState] = useState<string>(STATES.find((value) => value === asked) ?? ALL);
  const [client, setClient] = useState(ALL);
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search.trim(), SEARCH_DELAY_MS);
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { list, error, isLoadingMore, loadMore, reload } = useInvoices(workspaceSlug, {
    state: state === ALL ? "" : state,
    client: client === ALL ? "" : client,
    search: debounced,
  });
  const { t } = useTranslation();
  // derived values
  const isFiltered = state !== ALL || client !== ALL || Boolean(debounced);

  if (list && !list.total && !isFiltered && !search)
    return (
      <EmptyStateDetailed
        align="center"
        assetKey="estimate"
        title={t("invoices.list.empty_title")}
        description={t("invoices.list.empty_description")}
        actions={[{ label: t("invoices.new"), variant: "primary", onClick: onNew }]}
      />
    );

  const renderList = () => {
    if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
    if (!list.results.length) return <p className="text-body-sm-regular text-tertiary">{t("invoices.list.nothing")}</p>;
    return (
      <InvoiceTable
        workspaceSlug={workspaceSlug}
        invoices={list.results}
        total={list.total}
        isLoadingMore={isLoadingMore}
        onLoadMore={loadMore}
      />
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-full sm:w-72">
          <InputField
            orientation="vertical"
            size="md"
            type="search"
            name="search"
            autoComplete="off"
            aria-label={t("invoices.list.search")}
            placeholder={t("invoices.list.search")}
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </span>
        <SelectField
          width="fit"
          size="md"
          aria-label={t("invoices.state.label")}
          options={[
            { value: ALL, label: t("invoices.state.all") },
            ...STATES.map((value) => ({
              value,
              label: t(value === "scheduled" ? "invoices.state.scheduled_filter" : `invoices.state.${value}`),
            })),
          ]}
          value={state}
          onValueChange={(value) => setState(value ?? ALL)}
        />
        {clients && clients.length > 1 && (
          <SelectField
            width="fit"
            size="md"
            aria-label={t("invoices.list.client")}
            options={[
              { value: ALL, label: t("invoices.list.all_clients") },
              ...clients.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            value={client}
            onValueChange={(value) => setClient(value ?? ALL)}
          />
        )}
      </div>
      {renderList()}
    </div>
  );
}

/** Every invoice, and what's ready to become one. The first time, an admin answers a few questions first. */
export const InvoicesPage = observer(function InvoicesPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [openWizard, setOpenWizard] = useState<"new" | "setup" | undefined>();
  // router
  const router = useAppRouter();
  const searchParams = useSearchParams();
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { isAdmin, canView } = useInvoiceAccess(workspaceSlug);
  const { data: settings, error, mutate } = useBillingSettings(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const tab = searchParams.get("tab") === "ready" ? "ready" : "all";
  const canStart = Boolean(settings?.is_set_up);

  const renderSetup = () => (
    <EmptyStateDetailed
      align="center"
      assetKey="estimate"
      title={t(isAdmin ? "invoices.set_up" : "invoices.list.empty_title")}
      description={t(isAdmin ? "invoices.set_up_description" : "invoices.needs_setup")}
      actions={
        isAdmin
          ? [{ label: t("invoices.set_up"), variant: "primary", onClick: () => setOpenWizard("setup") }]
          : undefined
      }
    />
  );

  const renderContent = () => {
    if (!workspaceUserInfo) return <PortalListLoader />;
    if (!canView)
      return (
        <EmptyStateDetailed
          align="center"
          assetKey="no-access"
          title={t("invoices.title")}
          description={t("invoices.ask_admin")}
        />
      );
    if (!settings) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!canStart) return renderSetup();
    return (
      <>
        {isAdmin && settings.missing.length > 0 && (
          <Banner
            placement="inline"
            variant="warning"
            title={t("billing_settings.missing_title")}
            description={settings.missing.map((key) => t(`billing_settings.missing.${key}`)).join(" ")}
            actions={
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                nativeButton={false}
                label={t("invoices.finish_setup")}
                render={<Link href={`/${workspaceSlug}/settings/billing/`} />}
              />
            }
          />
        )}
        <Tabs
          variant="contained"
          stretch="auto"
          value={tab}
          onValueChange={(value) =>
            router.replace(`/${workspaceSlug}/invoices/${value === "ready" ? "?tab=ready" : ""}`)
          }
        >
          <TabsList aria-label={t("invoices.tabs.label")}>
            <Tab value="all" label={t("invoices.tabs.all")} />
            <Tab value="ready" label={t("invoices.tabs.ready")} />
          </TabsList>
          <TabsPanel value="all">
            <div className="pt-5">
              <AllTab workspaceSlug={workspaceSlug} onNew={() => setOpenWizard("new")} />
            </div>
          </TabsPanel>
          <TabsPanel value="ready">
            <div className="pt-5">
              <ReadyTab workspaceSlug={workspaceSlug} />
            </div>
          </TabsPanel>
        </Tabs>
      </>
    );
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("invoices.title")}` : undefined} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("invoices.title")}
                      icon={<ReceiptOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {canView && canStart && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("invoices.new")}
                  onClick={() => setOpenWizard("new")}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-6 px-page-x py-6">{renderContent()}</div>
      </ContentWrapper>
      {canView && (
        <NewInvoiceWizard
          workspaceSlug={workspaceSlug}
          isOpen={openWizard === "new"}
          onClose={() => setOpenWizard(undefined)}
        />
      )}
      {canView && isAdmin && (
        <SetupWizard
          workspaceSlug={workspaceSlug}
          isOpen={openWizard === "setup"}
          onClose={() => setOpenWizard(undefined)}
        />
      )}
    </>
  );
});
