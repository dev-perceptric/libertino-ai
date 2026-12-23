/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TPageShare } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import type { INavigationPaneExtensionProps } from "@/components/pages/navigation-pane";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
import { sharedPagesService, usePageShare } from "@/hooks/use-shared-pages";
// local imports
import { COMMENTS_PER_PAGE, PageCommentForm, PageComments } from "./comments";
import { CLIENT_COMMENTS_HEADING_ID } from "./helper";

function CommentsLoader() {
  return (
    <Loader className="flex flex-col gap-3">
      <Loader.Item height="64px" width="100%" />
      <Loader.Item height="64px" width="100%" />
      <Loader.Item height="64px" width="100%" />
    </Loader>
  );
}

type TShareCommentsProps = {
  workspaceSlug: string;
  projectId: string;
  pageId: string;
  share: TPageShare;
  canShare: boolean;
  /** Whether someone at the client has joined, so a reply reaches them by email. */
  hasReaders: boolean;
  onChanged: () => Promise<void>;
};

function ShareComments(props: TShareCommentsProps) {
  const { workspaceSlug, projectId, pageId, share, canShare, hasReaders, onChanged } = props;
  // states
  const [isAllowing, setIsAllowing] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { list, error, isLoadingMore, loadMore, reload, showLast } = usePagedList(
    `PAGE_SHARE_COMMENTS_${share.id}`,
    (offset, limit) => sharedPagesService.comments(workspaceSlug, projectId, pageId, share.id, { offset, limit }),
    // The client may answer while the page is open
    { pageSize: COMMENTS_PER_PAGE, refreshInterval: 60_000 }
  );

  const handleAllow = async () => {
    setIsAllowing(true);
    try {
      await sharedPagesService.setCanComment(workspaceSlug, projectId, pageId, share.id, true);
    } catch (e) {
      showTimeError(t("shared_pages.share.not_saved"), e, t("client_portal.common.try_again"));
    }
    await onChanged();
    setIsAllowing(false);
  };

  const renderComments = () => {
    if (list?.results.length)
      return (
        <PageComments
          comments={list}
          clientLabel={t("shared_pages.comments.client")}
          onMore={loadMore}
          isLoadingMore={isLoadingMore}
        />
      );
    if (list)
      return (
        share.can_comment && (
          <p className="text-body-xs-regular text-tertiary">
            {t("shared_pages.comments.empty", { client: share.company_name })}
          </p>
        )
      );
    if (error) return <LoadErrorRow title={t("shared_pages.comments.load_error")} onRetry={reload} />;
    return <CommentsLoader />;
  };

  return (
    <div className="flex flex-col gap-5">
      {renderComments()}
      {share.can_comment ? (
        <PageCommentForm
          label={
            hasReaders
              ? t("shared_pages.comments.reply_placeholder", { client: share.company_name })
              : t("shared_pages.comments.placeholder")
          }
          onSend={(text) => sharedPagesService.comment(workspaceSlug, projectId, pageId, share.id, text)}
          onSent={() => {
            showLast();
            void onChanged();
          }}
          onRefused={() => void onChanged()}
        />
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body-xs-regular text-tertiary">
            {t("shared_pages.comments.off", { client: share.company_name })}
          </p>
          {canShare && (
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("shared_pages.comments.allow")}
              loading={isAllowing}
              onClick={() => void handleAllow()}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** Beside a page: what each client wrote about it, and the team's answers. */
export const ClientCommentsPane = observer(function ClientCommentsPane(props: INavigationPaneExtensionProps) {
  const { page } = props;
  // refs
  const headingRef = useRef<HTMLHeadingElement>(null);
  // states
  const [openShareId, setOpenShareId] = useState<string | undefined>();
  // hooks
  const { workspaceSlug, projectId } = useParams();
  const { data, error, refresh } = usePageShare(workspaceSlug?.toString(), projectId?.toString(), page.id);
  const { t } = useTranslation();
  // derived values
  const openShare = data?.shares.find(({ id }) => id === openShareId) ?? data?.shares[0];

  // It's still sliding in, and scrolling to it would push the page aside
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  const renderContent = () => {
    if (openShare && data)
      return (
        <>
          {data.shares.length > 1 && (
            <div className="shrink-0 overflow-x-auto">
              <Tabs variant="underline" value={openShare.id} onValueChange={(value: string) => setOpenShareId(value)}>
                <TabsList aria-label={t("shared_pages.comments.clients")}>
                  {data.shares.map((share) => (
                    <Tab key={share.id} value={share.id} label={share.company_name} />
                  ))}
                </TabsList>
              </Tabs>
            </div>
          )}
          <ShareComments
            key={openShare.id}
            workspaceSlug={workspaceSlug?.toString() ?? ""}
            projectId={projectId?.toString() ?? ""}
            pageId={page.id ?? ""}
            share={openShare}
            canShare={data.can_share}
            hasReaders={data.clients.some(({ id, people }) => id === openShare.company_id && people > 0)}
            onChanged={refresh}
          />
        </>
      );
    if (data) return <p className="text-body-xs-regular text-tertiary">{t("shared_pages.comments.not_shared")}</p>;
    if (error) return <LoadErrorRow title={t("shared_pages.comments.load_error")} onRetry={() => void refresh()} />;
    return <CommentsLoader />;
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6">
      <h2
        ref={headingRef}
        id={CLIENT_COMMENTS_HEADING_ID}
        tabIndex={-1}
        className="text-body-sm-semibold text-primary outline-none"
      >
        {t("shared_pages.comments.title")}
      </h2>
      {renderContent()}
    </section>
  );
});
