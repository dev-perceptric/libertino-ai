/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { useDuration } from "@/components/time-tracking/helper";
// services
import { ClientsService } from "@/services/client-portal";

const clientsService = new ClientsService();

type Props = {
  workspaceSlug: string;
  clientId: string;
  onRequests: () => void;
  /** Missing for someone who has no tab with budgets */
  onBudgets?: () => void;
};

function LinkedNumber(props: { text: string; onClick?: () => void }) {
  const { text, onClick } = props;
  if (!onClick) return <span className="text-body-sm-regular text-secondary">{text}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-body-sm-regular text-secondary underline decoration-subtle underline-offset-4 hover:text-primary"
    >
      {text}
    </button>
  );
}

/** What matters now at a client. Each number leads to the tab with the rest of it. */
export function ClientHeaderNumbers(props: Props) {
  const { workspaceSlug, clientId, onRequests, onBudgets } = props;
  // hooks
  const { data } = useSWR(`CLIENTS_SUMMARY_${clientId}`, () => clientsService.clientSummary(workspaceSlug, clientId));
  const formatDuration = useDuration();
  const { t } = useTranslation();

  // Extra information, so it's no loss when it doesn't load
  if (!data) return null;
  const { open_requests, waiting_reviews, left_this_month } = data;
  const getHours = ({ left_minutes, over_minutes }: NonNullable<typeof left_this_month>): string =>
    t(over_minutes ? "contacts.client.left_and_over" : "contacts.client.left", {
      left: formatDuration(left_minutes),
      over: formatDuration(over_minutes),
    });

  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      <LinkedNumber text={t("contacts.client.requests", { count: open_requests })} onClick={onRequests} />
      <LinkedNumber text={t("contacts.client.reviews", { count: waiting_reviews })} onClick={onRequests} />
      {left_this_month && <LinkedNumber text={getHours(left_this_month)} onClick={onBudgets} />}
    </div>
  );
}
