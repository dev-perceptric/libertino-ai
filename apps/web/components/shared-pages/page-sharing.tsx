/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useParams } from "next/navigation";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { ShareOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// hooks
import { useQueryParams } from "@/hooks/use-query-params";
import { usePageShare } from "@/hooks/use-shared-pages";
// store
import type { TPageInstance } from "@/store/pages/base-page";
// local imports
import { CLIENT_COMMENTS_HEADING_ID, CLIENT_COMMENTS_LINK_ID, CLIENT_COMMENTS_TAB, PAGE_TAB_PARAM } from "./helper";
import { SharePageDialog } from "./share-dialog";

type Props = { page: TPageInstance };

/** For admins, when the project has a client or had one who still has a share. `open` is missing for everyone else. */
export const useSharePageDialog = (page: TPageInstance): { open?: () => void; dialog: React.ReactNode } => {
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { workspaceSlug, projectId } = useParams();
  const { data, refresh } = usePageShare(workspaceSlug?.toString(), projectId?.toString(), page.id);

  const canOpen =
    data?.can_share && Boolean(data.clients.length || data.shares.length) && Boolean(page.id) && !page.archived_at;
  // Once the last share of a client who left is stopped, there's nothing to choose. It can't come back by itself later
  if (isOpen && data && !canOpen) setIsOpen(false);

  if (!canOpen || !page.id) return { dialog: null };

  return {
    open: () => {
      // Someone may have made the page private or public in the meantime
      void refresh();
      setIsOpen(true);
    },
    dialog: (
      <SharePageDialog
        isOpen={isOpen}
        workspaceSlug={workspaceSlug?.toString() ?? ""}
        projectId={projectId?.toString() ?? ""}
        pageId={page.id}
        data={data}
        onClose={() => setIsOpen(false)}
        onChanged={refresh}
      />
    ),
  };
};

/** In the bar above a page. A phone has no room for it there, the page's menu has it too. */
export const PageSharingControl = observer(function PageSharingControl(props: Props) {
  const { page } = props;
  // hooks
  const { open, dialog } = useSharePageDialog(page);
  const { t } = useTranslation();

  if (!open) return null;

  return (
    <div className="hidden md:flex">
      <Button
        variant="secondary"
        size="sm"
        stretch="auto"
        icon={<Icon icon={ShareOutline} />}
        label={t("shared_pages.share.action")}
        onClick={open}
      />
      {dialog}
    </div>
  );
});

/** Above the text of a shared page, where people are about to write. */
export const SharedPageBanner = observer(function SharedPageBanner(props: Props) {
  const { page } = props;
  // hooks
  const { workspaceSlug, projectId } = useParams();
  const { data } = usePageShare(workspaceSlug?.toString(), projectId?.toString(), page.id);
  const { updateQueryParams } = useQueryParams();
  const { t } = useTranslation();

  // Clients who left the project can't read it, and neither can anyone while it's archived
  const readers = data?.shares.filter(({ company_id }) => data.clients.some(({ id }) => id === company_id)) ?? [];

  if (!readers.length || page.archived_at) return null;

  const commentCount = readers.reduce((total, share) => total + share.client_comment_count, 0);

  return (
    <Banner
      placement="page"
      variant="info"
      title={t("shared_pages.banner", { count: readers.length, client: readers[0].company_name })}
      actions={
        <AnchorButton
          id={CLIENT_COMMENTS_LINK_ID}
          variant="secondary"
          size="sm"
          label={t("shared_pages.comments.open", { count: commentCount })}
          render={<Link href={updateQueryParams({ paramsToAdd: { [PAGE_TAB_PARAM]: CLIENT_COMMENTS_TAB } })} />}
          // With the comments open already, there's nothing new that takes the focus
          onClick={() => document.getElementById(CLIENT_COMMENTS_HEADING_ID)?.focus()}
        />
      }
    />
  );
});
