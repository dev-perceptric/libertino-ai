/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TPortalDocument } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import { COMMENTS_PER_PAGE, PageCommentForm, PageComments } from "@/components/shared-pages/comments";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// local imports
import { portalService, usePortal } from "./context";
import { PortalListLoader } from "./load-states";

type Props = {
  document: TPortalDocument;
  /** The document goes along, so a client who may not comment anymore sees that. */
  onChanged: () => void;
};

export function PortalDocumentComments(props: Props) {
  const { document, onChanged } = props;
  // hooks
  const { slug, portal, preview } = usePortal();
  const { t } = useTranslation();
  const { list, error, isLoadingMore, loadMore, reload, showLast } = usePagedList(
    `PORTAL_DOCUMENT_COMMENTS_${document.id}_${preview ?? ""}`,
    (offset, limit) => portalService.documentComments(slug, document.id, offset, limit, preview),
    // The team may answer while the page is open
    { pageSize: COMMENTS_PER_PAGE, refreshInterval: 60_000 }
  );
  // derived values
  const canComment = document.can_comment && !preview;

  if (!canComment && !(list ? list.total : document.comment_count)) return null;

  const renderComments = () => {
    if (list)
      return (
        list.results.length > 0 && (
          <PageComments comments={list} teamLabel={portal.name} onMore={loadMore} isLoadingMore={isLoadingMore} />
        )
      );
    if (error) return <LoadErrorRow title={t("shared_pages.comments.load_error")} onRetry={reload} />;
    return <PortalListLoader />;
  };

  return (
    <section className="flex flex-col gap-4 border-t border-subtle pt-8">
      <h2 className="text-body-sm-semibold text-primary">{t("shared_pages.documents.comments")}</h2>
      {renderComments()}
      {canComment && (
        <PageCommentForm
          label={t("shared_pages.comments.placeholder")}
          onSend={(text) => portalService.commentOnDocument(slug, document.id, text)}
          onSent={() => {
            showLast();
            onChanged();
          }}
          onRefused={onChanged}
        />
      )}
    </section>
  );
}
