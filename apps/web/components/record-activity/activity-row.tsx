/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TRecordActivity } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { useDates } from "@/components/project-overview/helper";
import { getIntlLocale } from "@/components/time-tracking/helper";
// local imports
import { useActivityValue } from "./helper";

type Props = {
  /** The rows of one change, with at least one. */
  event: TRecordActivity[];
  fieldLabel: (field: string, change: TRecordActivity) => string;
  formatValue?: (field: string, value: TActivityValue) => string | undefined;
  /** The whole sentence, for a change that reads better without the values from before and after. */
  describe?: (name: string, change: TRecordActivity) => string | undefined;
};

const VERBS = [
  "created",
  "updated",
  "deleted",
  "commented",
  "closed",
  "reopened",
  "joined",
  "sent",
  "answered",
  "reached",
  "shared",
  "unshared",
  "approved",
  "sent_back",
  "withdrawn",
  "cancelled",
  "opened",
  "credited",
  "scheduled",
  "published",
  "reminded",
  "accepted",
  "declined",
  "changes_asked",
  "payment_recorded",
  "payment_changed",
  "payment_removed",
  "refund_answered",
  "refunded",
  "credit_used",
  "written_off",
  "paid",
  "failed",
  "late",
] as const;

/** One change: who, what, from what to what, and when. */
export function ActivityRow(props: Props) {
  const { event, fieldLabel, formatValue, describe } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const { formatAgo } = useDates();
  const showValue = useActivityValue();
  // derived values
  const first = event[0];
  if (!first) return null;
  const { actor, at, source } = first;
  const name = actor?.name ?? t("record_activity.someone");
  const changes = event.filter((row) => row.field);
  const change = changes[0];
  // A verb from a newer server still reads as a change
  const verb = VERBS.find((known) => known === first.verb) ?? "updated";

  const ownSentence = changes.length === 1 && verb === "updated" && change ? describe?.(name, change) : undefined;

  const getSentence = () => {
    if (ownSentence) return ownSentence;
    if (verb !== "updated" || !change) return t(`record_activity.verbs.${verb}`, { name });
    if (changes.length > 1) return t("record_activity.changed_many", { name, count: changes.length });
    return t("record_activity.changed", { name, field: fieldLabel(change.field, change) });
  };

  const format = (field: string, value: TActivityValue) => formatValue?.(field, value) ?? showValue(value);

  return (
    <li className="flex gap-3 py-3">
      <span aria-hidden="true" className="shrink-0">
        <Avatar size="sm" src={getFileURL(actor?.avatar_url ?? "")} alt="" fallback={name.charAt(0)} />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-body-xs-regular break-words text-primary">{getSentence()}</p>
        {(ownSentence ? [] : changes).map((row) => {
          // Private texts and files only say that they changed
          if (row.old === null && row.new === null)
            return changes.length > 1 || verb !== "updated" ? (
              <p key={row.id} className="text-body-xs-regular break-words text-tertiary">
                {fieldLabel(row.field, row)}
              </p>
            ) : null;
          const values = { old: format(row.field, row.old), new: format(row.field, row.new) };
          return (
            <p key={row.id} className="text-body-xs-regular break-words text-secondary">
              {(changes.length > 1 || verb !== "updated") && (
                <span className="text-tertiary">{fieldLabel(row.field, row)}: </span>
              )}
              <span className="sr-only">{t("record_activity.from_to", values)}</span>
              <span aria-hidden="true">
                {values.old} <span className="inline-block rtl:rotate-180">→</span> {values.new}
              </span>
            </p>
          );
        })}
        <p className="text-caption-md-regular text-tertiary">
          <time
            dateTime={at}
            title={new Intl.DateTimeFormat(getIntlLocale(currentLocale), {
              dateStyle: "full",
              timeStyle: "short",
            }).format(new Date(at))}
          >
            {formatAgo(at)}
          </time>
          {source === "rule" && `, ${t("record_activity.by_rule")}`}
          {source === "api" && `, ${t("record_activity.by_api")}`}
          {source === "schedule" && `, ${t("record_activity.by_schedule")}`}
        </p>
      </div>
    </li>
  );
}
