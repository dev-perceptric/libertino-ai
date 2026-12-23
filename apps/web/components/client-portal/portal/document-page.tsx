/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import useSWR from "swr";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { PagesOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TPortalDocumentDetail } from "@plane/types";
import { isCommentEmpty } from "@plane/utils";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import { PageHead } from "@/components/core/page-title";
import { useDates } from "@/components/project-overview/helper";
// local imports
import { portalService, usePortal } from "./context";
import { PortalDocumentBody } from "./document-body";
import { PortalDocumentComments } from "./document-comments";
import { DocumentLogo } from "./document-logo";
import { PortalHeader } from "./header";

const NOT_FOUND = 404;

type TDocumentError = { status?: number } | undefined;

function DocumentLoader() {
  return (
    <Loader className="flex flex-col gap-4">
      <Loader.Item height="36px" width="60%" />
      <Loader.Item height="16px" width="100%" />
      <Loader.Item height="16px" width="90%" />
      <Loader.Item height="16px" width="95%" />
      <Loader.Item height="16px" width="40%" />
    </Loader>
  );
}

export function PortalDocumentPage(props: { documentId: string }) {
  const { documentId } = props;
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const { t } = useTranslation();
  const { formatAgo } = useDates();
  const { data, error, mutate } = useSWR<TPortalDocumentDetail, TDocumentError>(
    `PORTAL_DOCUMENT_${documentId}_${preview ?? ""}`,
    () => portalService.document(slug, documentId, preview),
    { shouldRetryOnError: (e) => e?.status !== NOT_FOUND }
  );
  // derived values
  const isGone = error?.status === NOT_FOUND;
  // What was read before goes away too
  const document = isGone ? undefined : data;
  const name = document && (document.name || t("shared_pages.untitled"));

  const renderContent = () => {
    if (isGone)
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("shared_pages.documents.not_shared")}
          customButton={
            <div className="flex justify-center">
              <AnchorButton
                variant="secondary"
                size="md"
                label={t("shared_pages.documents.see_all")}
                render={<Link href={getPath("documents")} />}
              />
            </div>
          }
          rootClassName="py-10"
        />
      );
    if (document)
      return (
        <article className="flex flex-col gap-8">
          <header className="flex flex-col gap-2">
            {document.logo.in_use && <DocumentLogo logo={document.logo} size={32} />}
            <h1 className="text-h3-semibold break-words text-primary">{name}</h1>
            <p className="text-caption-md-regular break-words text-tertiary">
              {[
                document.project_name,
                portal.companies.length > 1 && document.company_name,
                t("shared_pages.documents.updated", { when: formatAgo(document.updated_at) }),
                document.is_closed && t("client_portal.item.project_closed_badge"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </header>
          {isCommentEmpty(document.html) ? (
            <p className="text-body-sm-regular text-tertiary">{t("shared_pages.documents.empty_page")}</p>
          ) : (
            // The editor reads its text once, so a newer version gets a new one
            <PortalDocumentBody key={document.updated_at} documentId={document.id} html={document.html} />
          )}
          <PortalDocumentComments document={document} onChanged={() => void mutate()} />
        </article>
      );
    if (error)
      return <LoadErrorRow title={t("shared_pages.documents.document_load_error")} onRetry={() => void mutate()} />;
    return <DocumentLoader />;
  };

  return (
    <>
      <PageHead title={name ?? `${portal.name} - ${t("shared_pages.documents.title")}`} />
      <PortalHeader
        icon={<PagesOutline className="size-4 text-tertiary" />}
        label={t("shared_pages.documents.title")}
        href={getPath("documents")}
        current={name}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
        <div className="mx-auto w-full max-w-[750px]">{renderContent()}</div>
      </div>
    </>
  );
}
