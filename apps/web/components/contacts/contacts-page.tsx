/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { MembersOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TContact } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { SearchField } from "@/components/deals/search-field";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useContact, useContacts } from "@/hooks/use-contacts";
import { useElementWidth } from "@/hooks/use-element-width";
// local imports
import { ContactDialog } from "./contact-dialog";
import { ContactPanel } from "./contact-panel";
import { CONTACT_STAGES, isContactStage, PORTAL_TEXTS } from "./helper";

const PAGE = 50;
/** With less room the columns don't fit, so each person gets a card. */
const TABLE_WIDTH = 760;
const EVERYONE = "all";

const renderText = (text: string) => (
  <span className="block max-w-56 truncate text-body-xs-regular text-secondary" title={text || undefined}>
    {text}
  </span>
);

/** Everyone the team talks to, at every client and at none. */
export const ContactsPage = observer(function ContactsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // router
  const router = useAppRouter();
  const params = useSearchParams();
  // The filters are part of the address, so a link shows the same people
  const search = params.get("search") ?? "";
  const asked = params.get("stage");
  const stage = isContactStage(asked) ? asked : undefined;
  // A link to one person opens them next to the list
  const contactId = params.get("contact") ?? undefined;
  // states
  const [count, setCount] = useState(PAGE);
  const [shown, setShown] = useState<TContact>();
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const query = { ...(search ? { search } : {}), ...(stage ? { stage } : {}) };
  const { data, error, mutate, isValidating, canView } = useContacts(workspaceSlug, query, count);
  const { ref, width } = useElementWidth();
  const { t } = useTranslation();
  const { data: linked, mutate: setLinked } = useContact(workspaceSlug, contactId, (problem) => {
    showTimeError(t("client_portal.common.load_failed"), problem, t("client_portal.common.try_again"));
    filter({ search, stage });
  });
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;
  // derived values
  const isFiltered = Boolean(search || stage);
  const isEmpty = Boolean(data && !data.total && !isFiltered);
  const opened = linked ?? shown;

  function filter(next: { search?: string; stage?: string }): void {
    const address = new URLSearchParams();
    if (next.search) address.set("search", next.search);
    if (next.stage) address.set("stage", next.stage);
    setCount(PAGE);
    router.replace(`/${workspaceSlug}/contacts/${address.size ? `?${address.toString()}` : ""}`);
  }

  const show = (contact: TContact): void => {
    setShown(contact);
    setIsPanelOpen(true);
    if (contactId) filter({ search, stage });
  };

  const close = (): void => {
    setIsPanelOpen(false);
    if (!contactId) return;
    // They stay on screen while the panel closes
    setShown(linked);
    filter({ search, stage });
  };

  const renderPortal = (contact: TContact) => (
    <Badge
      variant={contact.portal === "joined" ? "success" : "neutral"}
      size="sm"
      label={t(PORTAL_TEXTS[contact.portal])}
    />
  );

  const columns: DataTableColumn<TContact>[] = [
    {
      key: "name",
      content: t("contacts.fields.name"),
      tdRender: (contact) => (
        <button
          type="button"
          onClick={() => show(contact)}
          className="block max-w-56 min-w-32 truncate py-1 text-start text-body-xs-medium text-primary hover:underline"
          title={contact.name || contact.email}
        >
          {contact.name || contact.email}
        </button>
      ),
    },
    {
      key: "company",
      content: t("contacts.fields.company"),
      tdRender: ({ company }) => renderText(company?.name ?? ""),
    },
    { key: "job_title", content: t("contacts.fields.job_title"), tdRender: (row) => renderText(row.job_title) },
    { key: "email", content: t("contacts.fields.email"), tdRender: (row) => renderText(row.email) },
    { key: "phone", content: t("contacts.fields.phone"), tdRender: (row) => renderText(row.phone) },
    { key: "portal", content: t("contacts.fields.portal"), tdRender: renderPortal },
  ];

  const renderRows = (rows: TContact[]) => {
    if (width !== undefined && width < TABLE_WIDTH)
      return (
        <ul className="flex flex-col gap-2">
          {rows.map((contact) => (
            <li key={contact.id}>
              <button
                type="button"
                onClick={() => show(contact)}
                className="flex w-full items-start justify-between gap-3 rounded-lg border border-subtle bg-layer-2 p-3 text-start hover:bg-layer-2-hover"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-body-sm-medium break-words text-primary">{contact.name || contact.email}</span>
                  <span className="text-body-xs-regular break-words text-tertiary">
                    {[contact.job_title, contact.company?.name].filter(Boolean).join(" · ") || contact.email}
                  </span>
                </span>
                <span className="shrink-0">{renderPortal(contact)}</span>
              </button>
            </li>
          ))}
        </ul>
      );
    return <DataTable<TContact> columns={columns} data={rows} keyExtractor={({ id }) => id} />;
  };

  const renderList = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!data.results.length)
      return (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-body-sm-regular text-tertiary">{t("contacts.no_match")}</p>
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("deals.filters.clear")}
            onClick={() => filter({})}
          />
        </div>
      );
    return (
      <>
        {renderRows(data.results)}
        {data.total > data.results.length && (
          <span className="self-center">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("time.report.show_more")}
              loading={isValidating}
              onClick={() => setCount((current) => current + PAGE)}
            />
          </span>
        )}
      </>
    );
  };

  return (
    <>
      <PageHead title={t("contacts.title")} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("contacts.title")}
                      icon={<MembersOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {data?.can_add && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("contacts.add")}
                  onClick={() => setIsAdding(true)}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        {isEmpty ? (
          <EmptyStateDetailed
            align="center"
            assetKey="customer"
            rootClassName="px-page-x"
            title={t("contacts.empty.title")}
            description={t("contacts.empty.description")}
            actions={
              data?.can_add
                ? [{ label: t("contacts.add"), variant: "primary", onClick: () => setIsAdding(true) }]
                : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-4 px-page-x py-6">
            <div className="flex flex-wrap items-center gap-2">
              <SearchField
                label={t("contacts.search")}
                value={search}
                onChange={(text) => filter({ search: text, stage })}
              />
              <SelectField
                variant="pill"
                size="md"
                aria-label={t("contacts.filter.label")}
                options={[
                  { value: EVERYONE, label: t("contacts.filter.all") },
                  ...CONTACT_STAGES.map((value) => ({ value, label: t(`contacts.filter.${value}`) })),
                ]}
                value={stage ?? EVERYONE}
                onValueChange={(value) => filter({ search, stage: value && value !== EVERYONE ? value : undefined })}
              />
              {data && (
                <span role="status" className="text-body-xs-regular text-tertiary">
                  {t("contacts.count", { count: data.total })}
                </span>
              )}
            </div>
            <div ref={ref} className="flex flex-col gap-4">
              {renderList()}
            </div>
          </div>
        )}
      </ContentWrapper>
      <ContactDialog
        workspaceSlug={workspaceSlug}
        isOpen={isAdding}
        onSaved={show}
        onClose={() => setIsAdding(false)}
      />
      {opened && (
        <ContactPanel
          workspaceSlug={workspaceSlug}
          contact={opened}
          isOpen={isPanelOpen || Boolean(linked)}
          onChange={(contact) => {
            if (!contact) close();
            else if (linked) void setLinked(contact, { revalidate: false });
            else setShown(contact);
          }}
          onClose={close}
        />
      )}
    </>
  );
});
