/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TReviewRound } from "@plane/types";
import { renderFormattedDate } from "@plane/utils";
// local imports
import { ClientFileRow, ClientLinkRow } from "./file-row";

type Props = {
  round: TReviewRound;
  getFileUrl: (url: string) => string;
};

/** What the team sent to look at: a note, files and links. */
export function ReviewVersionContent(props: Props) {
  const { round, getFileUrl } = props;

  return (
    <>
      {round.note && <p className="text-body-xs-regular break-words whitespace-pre-wrap text-primary">{round.note}</p>}
      {(round.files.length > 0 || round.links.length > 0) && (
        <div className="flex flex-col gap-1.5">
          {round.files.map((file) => (
            <ClientFileRow key={file.id} file={file} href={getFileUrl(file.url)} />
          ))}
          {round.links.map((link) => (
            <ClientLinkRow key={link.url} link={link} />
          ))}
        </div>
      )}
    </>
  );
}

/** A version the client can't answer anymore, with what they said if they did. */
export function ReviewVersionAnswer(props: Props) {
  const { round, getFileUrl } = props;
  // plane hooks
  const { t } = useTranslation();
  const isApproved = round.decision === "approved";

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-subtle p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body-xs-medium text-primary">
          {t("client_portal.review.version", { version: round.version })}
        </span>
        {round.decision && (
          <Badge
            variant={isApproved ? "success" : "warning"}
            size="sm"
            label={isApproved ? t("client_portal.review.approved") : t("client_portal.review.changes_asked")}
          />
        )}
        <span className="text-caption-md-regular text-tertiary">
          {round.decided_by}
          {round.decided_at && ` · ${renderFormattedDate(round.decided_at)}`}
        </span>
      </div>
      {round.comment && (
        <blockquote className="border-l-2 border-strong pl-3 text-body-xs-regular break-words whitespace-pre-wrap text-secondary">
          {round.comment}
        </blockquote>
      )}
      <ReviewVersionContent round={round} getFileUrl={getFileUrl} />
    </div>
  );
}
