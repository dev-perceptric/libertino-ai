/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { TickOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPortalItemDetail, TReviewDecision, TReviewRound } from "@plane/types";
import { calculateTimeAgo } from "@plane/utils";
// local imports
import { ReviewVersionContent } from "../common/review-version";
import { portalService, usePortal } from "./context";

type Props = {
  itemId: string;
  round: TReviewRound;
  onAnswered: (item?: TPortalItemDetail) => void;
};

/** The field shows up after a click on "Ask for changes", so the cursor goes straight to it. */
const focusField = (field: HTMLElement | null) => field?.focus();

/** The version waiting for the client. Approving takes one click, asking for changes needs a few words. */
export function PortalReviewCard(props: Props) {
  const { itemId, round, onAnswered } = props;
  // states
  const [isAskingForChanges, setIsAskingForChanges] = useState(false);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState<TReviewDecision | null>(null);
  // hooks
  const { slug, preview, getFileUrl } = usePortal();
  const { t } = useTranslation();

  const handleAnswer = async (decision: TReviewDecision) => {
    if (decision === "changes" && !comment.trim()) {
      setError(t("client_portal.review.comment_required"));
      return;
    }
    setSubmitting(decision);
    try {
      const item = await portalService.answerReview(slug, itemId, round.id, { decision, comment: comment.trim() });
      setToast({
        type: "success",
        title:
          decision === "approved"
            ? t("client_portal.review.approved_toast")
            : t("client_portal.review.changes_asked_toast"),
        message: t("client_portal.review.team_knows"),
      });
      onAnswered(item);
    } catch (e) {
      setToast({
        type: "error",
        title: t("client_portal.review.not_sent"),
        message: (e as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"),
      });
      setSubmitting(null);
      // A coworker may have answered first, so show what's true now
      onAnswered();
    }
  };

  return (
    <section
      aria-label={t("client_portal.review.ready")}
      className="flex flex-col gap-4 rounded-xl border border-accent-strong bg-layer-2 p-4 shadow-raised-100"
    >
      <div className="flex flex-col gap-0.5">
        <h2 className="text-body-sm-semibold text-primary">{t("client_portal.review.ready")}</h2>
        <p className="text-caption-md-regular text-tertiary">
          {t("client_portal.review.sent_by", {
            version: round.version,
            name: round.sent_by,
            time: calculateTimeAgo(round.sent_at),
          })}
        </p>
      </div>
      <ReviewVersionContent round={round} getFileUrl={getFileUrl} />
      {isAskingForChanges && (
        <TextAreaField
          size="lg"
          label={t("client_portal.review.comment_label")}
          description={t("client_portal.review.comment_description")}
          autoResize
          ref={focusField}
          maxRows={12}
          rows={3}
          maxLength={10000}
          value={comment}
          onChange={(e) => {
            setComment(e.target.value);
            setError(undefined);
          }}
          error={error}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {isAskingForChanges ? (
          <>
            <Button
              variant="primary"
              size="lg"
              stretch="auto"
              label={t("client_portal.review.send_changes")}
              loading={submitting === "changes"}
              onClick={() => void handleAnswer("changes")}
            />
            <Button
              variant="ghost"
              size="lg"
              stretch="auto"
              label={t("client_portal.common.cancel")}
              disabled={submitting !== null}
              onClick={() => {
                setIsAskingForChanges(false);
                setError(undefined);
              }}
            />
          </>
        ) : (
          <>
            <Button
              variant="primary"
              size="lg"
              stretch="auto"
              icon={<Icon icon={TickOutline} />}
              label={t("client_portal.review.approve")}
              loading={submitting === "approved"}
              disabled={Boolean(preview)}
              onClick={() => void handleAnswer("approved")}
            />
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("client_portal.review.ask_for_changes")}
              disabled={Boolean(preview) || submitting !== null}
              onClick={() => setIsAskingForChanges(true)}
            />
          </>
        )}
      </div>
    </section>
  );
}
