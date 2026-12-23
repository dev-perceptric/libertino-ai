/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TApproval, TApprovalDecision, TApprovalFact } from "@plane/types";
// components
import { PersonLabel } from "@/components/common/person-label";
import { useDates } from "@/components/project-overview/helper";
// hooks
import { useDateText } from "@/hooks/use-date-text";

type Props = {
  approval: TApproval;
  /** For the keyboard, after the request above is decided. */
  titleId: string;
  isPicked: boolean;
  /** What happens to this one right now. */
  busy: TApprovalDecision | undefined;
  isDisabled: boolean;
  /** Why the last decision about it didn't work. */
  error: string | undefined;
  showsWaitsFor: boolean;
  onPick: (isPicked: boolean) => void;
  onApprove: () => void;
  onSendBack: () => void;
};

/** One request: who asks for what, what's good to know, and the two answers. */
export function ApprovalRow(props: Props) {
  const { approval, titleId, isPicked, busy, isDisabled, error, showsWaitsFor, onPick, onApprove, onSendBack } = props;
  // hooks
  const { t } = useTranslation();
  const { formatAgo } = useDates();
  const { text, params } = useDateText();
  // derived values
  const { card, person } = approval;
  const getFact = (value: TApprovalFact) =>
    typeof value === "object" ? t(value.text_key, params(value.params)) : String(text(value));
  const title = t(card.title_key, params(card.params));

  return (
    <li className="flex flex-col gap-3 p-4 md:flex-row md:items-start md:gap-6">
      <div className="flex min-w-0 flex-1 gap-3">
        <span className="flex h-6 shrink-0 items-center">
          <Checkbox
            checked={isPicked}
            disabled={isDisabled}
            aria-label={t("approvals.pick", { title: `${person.name}, ${title}` })}
            onCheckedChange={onPick}
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              id={titleId}
              href={card.url}
              className="min-w-0 rounded-sm text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
            >
              {title}
            </Link>
            {approval.is_late && (
              <span title={t("approvals.late_hint")}>
                <Badge variant="danger" size="sm" label={t("approvals.late")} />
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <PersonLabel name={person.name} avatarUrl={person.avatar_url} />
            <time dateTime={approval.asked_at} className="text-caption-md-regular text-tertiary">
              {formatAgo(approval.asked_at)}
            </time>
          </div>
          {card.facts.length > 0 && (
            <dl className="flex flex-wrap gap-x-5 gap-y-1">
              {card.facts.map((fact) => (
                <div key={fact.label_key} className="flex min-w-0 gap-1.5 text-body-xs-regular">
                  <dt className="text-tertiary">{t(fact.label_key)}</dt>
                  <dd className="min-w-0 break-words text-primary tabular-nums">{getFact(fact.value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {card.warnings.map((warning) => (
            <p key={warning.text_key} className="flex gap-1.5 text-body-xs-regular text-warning-primary">
              <WarningTriangleOutline aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{t(warning.text_key, params(warning.params))}</span>
            </p>
          ))}
          {showsWaitsFor && approval.waits_for.length > 0 && (
            <p className="text-caption-md-regular break-words text-tertiary">
              {t("approvals.waits_for", { names: approval.waits_for.join(", ") })}
            </p>
          )}
          {error && <p className="text-body-xs-regular break-words text-danger-primary">{error}</p>}
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-2">
        <Button
          variant="secondary"
          size="lg"
          stretch="full"
          label={t("approvals.send_back")}
          aria-label={`${t("approvals.send_back")}: ${title}`}
          loading={busy === "sent_back"}
          disabled={isDisabled}
          onClick={onSendBack}
        />
        <Button
          variant="primary"
          size="lg"
          stretch="full"
          label={t("approvals.approve")}
          aria-label={`${t("approvals.approve")}: ${title}`}
          loading={busy === "approved"}
          disabled={isDisabled}
          onClick={onApprove}
        />
      </div>
    </li>
  );
}
