/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { PagesOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalDocument } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import { PageHead } from "@/components/core/page-title";
import { useDates } from "@/components/project-overview/helper";
import { Agreements } from "@/components/proposals/portal/accepted";
import { useAgreements } from "@/components/proposals/portal/use-portal-proposals";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// local imports
import { portalService, usePortal } from "./context";
import { DocumentLogo } from "./document-logo";
import { PortalHeader } from "./header";
import { PortalReportGroup, usePortalReports } from "./latest-report";
import { PortalListLoader } from "./load-states";

const DOCUMENTS_PER_PAGE = 50;

function DocumentRow(props: { document: TPortalDocument }) {
  const { document } = props;
  // hooks
  const { portal, getPath } = usePortal();
  const { t } = useTranslation();
  const { formatAgo } = useDates();
  // derived values
  const details = [
    document.project_name,
    portal.companies.length > 1 && document.company_name,
    t("shared_pages.documents.updated", { when: formatAgo(document.updated_at) }),
    document.is_closed && t("client_portal.item.project_closed_badge"),
    document.comment_count > 0 && t("shared_pages.documents.comment_count", { count: document.comment_count }),
  ];

  return (
    <li>
      <Link
        href={getPath(`documents/${document.id}`)}
        className="flex items-start gap-3 px-4 py-3 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
      >
        <span className="grid size-5 shrink-0 place-items-center">
          <DocumentLogo logo={document.logo} size={16} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body-sm-medium break-words text-primary">
            {document.name || t("shared_pages.untitled")}
          </span>
          <span className="text-caption-md-regular break-words text-tertiary">
            {details.filter(Boolean).join(" · ")}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Pages the team shares with this client, the newest change first. */
export function PortalDocuments() {
  // hooks
  const { slug, portal, preview } = usePortal();
  const { t } = useTranslation();
  const { list, error, isLoadingMore, loadMore, reload } = usePagedList(
    `PORTAL_DOCUMENTS_${slug}_${preview ?? ""}`,
    (offset, limit) => portalService.documents(slug, offset, limit, preview),
    { pageSize: DOCUMENTS_PER_PAGE }
  );
  const reports = usePortalReports();
  const hasReports = Boolean(reports.list?.results.length);

  const agreements = useAgreements();
  const hasAgreements = Boolean(agreements.list?.results.length);

  const renderContent = () => {
    if (list?.results.length)
      return (
        <div className="flex flex-col items-start gap-3">
          {(hasAgreements || hasReports) && (
            <h2 className="text-body-sm-semibold text-tertiary">{t("shared_pages.documents.title")}</h2>
          )}
          <ul className="flex w-full flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
            {list.results.map((document) => (
              <DocumentRow key={document.id} document={document} />
            ))}
          </ul>
          {list.results.length < list.total && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("shared_pages.documents.more")}
              loading={isLoadingMore}
              onClick={loadMore}
            />
          )}
        </div>
      );
    // The agreements and the reports say enough, or are still on their way
    if (list && (hasAgreements || hasReports || agreements.isLoading || agreements.error)) return null;
    if (list && (reports.list || reports.error))
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("shared_pages.documents.empty_title")}
          description={t("shared_pages.documents.empty_description", { team: portal.name })}
          rootClassName="py-10"
        />
      );
    if (error) return <LoadErrorRow title={t("shared_pages.documents.load_error")} onRetry={reload} />;
    return <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={`${portal.name} - ${t("shared_pages.documents.title")}`} />
      <PortalHeader
        icon={<PagesOutline className="size-4 text-tertiary" />}
        label={t("shared_pages.documents.title")}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-page-x py-6">
        <Agreements agreements={agreements} />
        <PortalReportGroup reports={reports} />
        {renderContent()}
      </div>
    </>
  );
}
