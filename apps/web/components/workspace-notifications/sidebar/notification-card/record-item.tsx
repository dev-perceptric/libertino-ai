/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { ClockOutline, InboxOutline } from "@makeplane/propel/icons";
import { Row } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TEvery, TNotificationRecord } from "@plane/types";
import { cn, getFileURL } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";
import { usePeriodName } from "@/components/budgets/retainer/helper";
import { useDates } from "@/components/project-overview/helper";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { useNotification } from "@/hooks/store/notifications/use-notification";
import { useDateText } from "@/hooks/use-date-text";
// local imports
import { NotificationOption } from "./options";

const RECORD_SENDER = "module:";

/** True for messages about anything but work items. Those have their own card. */
export const isAboutRecord = (sender: string | undefined) => Boolean(sender?.startsWith(RECORD_SENDER));

const isRecord = (data: unknown): data is TNotificationRecord =>
  typeof data === "object" && data !== null && "text_key" in data && "url" in data;

type TPeriod = { starts_on: string; ends_on: string; every: TEvery };

/** A message about one month of a retainer says which one. */
const isPeriod = (params: Record<string, unknown>): params is TPeriod =>
  ["starts_on", "ends_on", "every"].every((name) => typeof params[name] === "string" && params[name]);

/** An amount with its currency, such as what a client paid. */
const AMOUNTS = ["amount", "over", "left", "parts", "price"];

const isParams = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** A message about a record such as working hours or an approval. It's a link to that record. */
export const RecordNotificationItem = observer(function RecordNotificationItem(props: {
  workspaceSlug: string;
  notificationId: string;
}) {
  const { workspaceSlug, notificationId } = props;
  // states
  const [isSnoozeStateModalOpen, setIsSnoozeStateModalOpen] = useState(false);
  const [customSnoozeModal, setCustomSnoozeModal] = useState(false);
  // hooks
  const { asJson: notification, markNotificationAsRead } = useNotification(notificationId);
  const { t } = useTranslation();
  const { formatAgo, formatDate } = useDates();
  const { params: formatParams } = useDateText();
  const getPeriodName = usePeriodName();
  const formatMoney = useMoney();
  // derived values
  const data: unknown = notification.data;
  if (!notification.id || !isRecord(data)) return null;
  const isUnread = notification.read_at === null;
  const actor = notification.triggered_by_details;
  const actorName = actor?.display_name || actor?.first_name || "";
  const { currency } = data.params;
  const amounts =
    typeof currency === "string"
      ? AMOUNTS.flatMap((key) => {
          const amount = data.params[key];
          return typeof amount === "string" ? [[key, formatMoney(amount, currency)]] : [];
        })
      : [];
  const params = {
    ...formatParams(data.params),
    ...Object.fromEntries(amounts),
    ...(isPeriod(data.params) && { period: getPeriodName(data.params, data.params.every, true) }),
  };
  // What it's about comes from the texts of its module
  const { title_key: titleKey, title_params: titleParams } = data.params;
  const about =
    typeof titleKey === "string" ? t(titleKey, isParams(titleParams) ? formatParams(titleParams) : {}) : undefined;
  // A newer server can send texts this version doesn't have
  const sentence = t(data.text_key, params);
  const isKnown = sentence !== data.text_key;

  const handleOpen = () => {
    if (isUnread) void markNotificationAsRead(workspaceSlug);
  };

  return (
    <Row className="group relative flex items-center gap-2 border-b border-subtle py-4 transition-all hover:bg-layer-1/30">
      {isUnread && (
        <span aria-hidden="true" className="absolute top-1/2 left-2 size-1.5 rounded-full bg-accent-primary" />
      )}
      <div className="flex w-full min-w-0 gap-2">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-layer-1">
          {actor ? (
            <Avatar alt="" fallback={actorName.charAt(0).toUpperCase()} src={getFileURL(actor.avatar_url)} size="xl" />
          ) : (
            <InboxOutline aria-hidden="true" className="size-5 text-tertiary" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
          <div className="flex items-start gap-3">
            <Link
              href={data.url}
              onClick={handleOpen}
              className={cn(
                // The link covers the whole card
                "line-clamp-3 min-w-0 flex-1 break-words outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-accent-strong focus-visible:after:ring-inset",
                isUnread ? "text-body-xs-semibold text-primary" : "text-body-xs-regular text-secondary"
              )}
            >
              {isKnown ? sentence : (about ?? actorName)}
            </Link>
            <div className="relative z-1">
              <NotificationOption
                workspaceSlug={workspaceSlug}
                notificationId={notificationId}
                isSnoozeStateModalOpen={isSnoozeStateModalOpen}
                setIsSnoozeStateModalOpen={setIsSnoozeStateModalOpen}
                customSnoozeModal={customSnoozeModal}
                setCustomSnoozeModal={setCustomSnoozeModal}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 text-caption-sm-regular">
            <span className="min-w-0 truncate text-secondary">{isKnown && about}</span>
            <span className="flex shrink-0 items-center gap-1 text-tertiary">
              {notification.snoozed_till ? (
                <>
                  <ClockOutline aria-hidden="true" className="size-4" />
                  {formatDate(dayOf(String(notification.snoozed_till)))}
                </>
              ) : (
                notification.created_at && formatAgo(String(notification.created_at))
              )}
            </span>
          </div>
        </div>
      </div>
    </Row>
  );
});
