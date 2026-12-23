/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Button } from "@makeplane/propel/components/button";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { ActivityCommentCard, ActivityCommentHeader, ActivityTimelineTimestamp } from "@plane/blocks/activity";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPortalComment } from "@plane/types";
import { calculateTimeAgo, getFileURL, renderFormattedDate, renderFormattedTime } from "@plane/utils";
// local imports
import { portalService, usePortal } from "./context";

/** Images in a comment load through the portal, which checks access for every one of them. */
const withFileUrls = (html: string, getFileUrl: (url: string, inline?: boolean) => string) =>
  html.replace(
    /src="(\/api\/portal\/[^"]+)"/g,
    (_, url: string) => `src="${getFileUrl(url.replaceAll("&amp;", "&"), true).replaceAll("&", "&amp;")}"`
  );

type Props = {
  itemId: string;
  comments: TPortalComment[];
  /** The project is closed, so there's nobody to write to. */
  isReadOnly: boolean;
  onCommented: (comment: TPortalComment) => void;
};

export function PortalComments(props: Props) {
  const { itemId, comments, isReadOnly, onCommented } = props;
  // states
  const [text, setText] = useState("");
  const [isSending, setIsSending] = useState(false);
  // hooks
  const { slug, portal, preview, getFileUrl } = usePortal();
  const { t } = useTranslation();

  const handleSend = async () => {
    if (!text.trim() || isSending) return;
    setIsSending(true);
    try {
      onCommented(await portalService.comment(slug, itemId, text.trim()));
      setText("");
    } catch (error) {
      setToast({
        type: "error",
        title: t("client_portal.comments.not_sent"),
        message: (error as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"),
      });
    } finally {
      setIsSending(false);
    }
  };

  const canComment = !preview && !isReadOnly;

  if (!canComment && comments.length === 0) return null;

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-body-sm-semibold text-primary">{t("client_portal.comments.title")}</h2>
      {comments.length > 0 && (
        <div className="flex flex-col">
          {comments.map((comment, index) => (
            <ActivityCommentCard
              key={comment.id}
              id={`comment-${comment.id}`}
              showConnector={index < comments.length - 1}
              avatar={
                <Avatar
                  alt={comment.author}
                  fallback={comment.author[0]?.toUpperCase()}
                  size="2xs"
                  src={getFileURL(comment.avatar_url ?? "")}
                />
              }
              header={
                <ActivityCommentHeader
                  author={comment.author}
                  action={comment.is_team ? portal.name : undefined}
                  timestamp={
                    <ActivityTimelineTimestamp
                      tooltip={`${renderFormattedDate(comment.created_at)} ${renderFormattedTime(comment.created_at)}`}
                    >
                      {calculateTimeAgo(comment.created_at)}
                    </ActivityTimelineTimestamp>
                  }
                />
              }
            >
              <div
                className="flex flex-col gap-2 break-words [&_a]:text-accent-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-strong [&_blockquote]:pl-3 [&_img]:max-h-96 [&_img]:max-w-full [&_img]:rounded-md [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_ul]:list-disc [&_ul]:pl-5"
                // The API builds this from an allowlist of plain tags (`client_comment_html`)
                dangerouslySetInnerHTML={{ __html: withFileUrls(comment.html, getFileUrl) }}
              />
            </ActivityCommentCard>
          ))}
        </div>
      )}
      {canComment && (
        <div className="flex flex-col items-end gap-2">
          <div className="w-full">
            <TextAreaField
              size="lg"
              autoResize
              rows={3}
              maxRows={12}
              maxLength={10000}
              aria-label={t("client_portal.comments.placeholder")}
              placeholder={t("client_portal.comments.placeholder")}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void handleSend();
              }}
            />
          </div>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("client_portal.comments.send")}
            loading={isSending}
            disabled={!text.trim()}
            onClick={() => void handleSend()}
          />
        </div>
      )}
    </section>
  );
}
