/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { ActivityCommentCard, ActivityCommentHeader, ActivityTimelineTimestamp } from "@plane/blocks/activity";
import { useTranslation } from "@plane/i18n";
import type { TPageShareComments } from "@plane/types";
import { renderFormattedDate, renderFormattedTime } from "@plane/utils";
// components
import { useDates } from "@/components/project-overview/helper";
import { showTimeError } from "@/components/time-tracking/helper";

type TListProps = {
  comments: TPageShareComments;
  /** What stands behind the name of someone at the client. */
  clientLabel?: string;
  /** What stands behind the name of someone on the team. */
  teamLabel?: string;
  onMore: () => void;
  isLoadingMore: boolean;
};

/** The server sends this many at most. */
export const COMMENTS_PER_PAGE = 200;

/** What the client and the team wrote about a page, oldest first. */
export function PageComments(props: TListProps) {
  const { comments, clientLabel, teamLabel, onMore, isLoadingMore } = props;
  // hooks
  const { t } = useTranslation();
  const { formatAgo } = useDates();

  return (
    <div className="flex flex-col items-start">
      {comments.results.map((comment, index) => (
        <ActivityCommentCard
          key={comment.id}
          showConnector={index < comments.results.length - 1}
          avatar={<Avatar alt="" fallback={comment.author[0]?.toUpperCase()} size="2xs" />}
          header={
            <ActivityCommentHeader
              author={comment.author}
              action={
                comment.is_client ? clientLabel && <Badge size="sm" variant="neutral" label={clientLabel} /> : teamLabel
              }
              timestamp={
                <ActivityTimelineTimestamp
                  tooltip={`${renderFormattedDate(comment.created_at)} ${renderFormattedTime(comment.created_at)}`}
                >
                  {formatAgo(comment.created_at)}
                </ActivityTimelineTimestamp>
              }
            />
          }
        >
          <p className="break-words whitespace-pre-wrap">{comment.text}</p>
        </ActivityCommentCard>
      ))}
      {comments.results.length < comments.total && (
        <span className="pt-3">
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("shared_pages.comments.more")}
            loading={isLoadingMore}
            onClick={onMore}
          />
        </span>
      )}
    </div>
  );
}

type TFormProps = {
  label: string;
  onSend: (text: string) => Promise<unknown>;
  onSent: () => void;
  /** Whoever writes may not be allowed to anymore, so what's on screen needs a fresh look. */
  onRefused: () => void;
};

export function PageCommentForm(props: TFormProps) {
  const { label, onSend, onSent, onRefused } = props;
  // refs
  // The type the field's `ref` takes, for a textarea too
  const textRef = useRef<HTMLInputElement>(null);
  // states
  const [text, setText] = useState("");
  const [isSent, setIsSent] = useState(false);
  const [isSending, setIsSending] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSend = async () => {
    if (!text.trim() || isSending) return;
    setIsSending(true);
    try {
      await onSend(text.trim());
      setText("");
      setIsSent(true);
      // The button turns off without a text, and would take the focus with it
      textRef.current?.focus();
      onSent();
    } catch (error) {
      showTimeError(t("shared_pages.comments.not_sent"), error, t("client_portal.common.try_again"));
      onRefused();
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form
      className="flex flex-col items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void handleSend();
      }}
    >
      <div className="w-full">
        <TextAreaField
          ref={textRef}
          size="lg"
          autoResize
          rows={3}
          maxRows={12}
          maxLength={10000}
          aria-label={label}
          placeholder={label}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setIsSent(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void handleSend();
          }}
        />
      </div>
      <Button
        type="submit"
        variant="secondary"
        size="md"
        stretch="auto"
        label={t("shared_pages.comments.send")}
        loading={isSending}
        disabled={!text.trim()}
      />
      <p role="status" className="sr-only">
        {isSent && t("shared_pages.comments.sent")}
      </p>
    </form>
  );
}
