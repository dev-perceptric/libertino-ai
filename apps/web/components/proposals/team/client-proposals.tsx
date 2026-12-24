/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { useDay } from "@/components/budgets/helper";
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { useClientProposals } from "@/hooks/use-proposals";
// local imports
import { getProposalPath, useProposalTotal, useVersionName } from "../helper";
import { ProposalStateBadge } from "./state-badge";

/** The newest proposal of every deal with this client. */
export const ClientProposals = observer(function ClientProposals(props: { workspaceSlug: string; clientId: string }) {
  const { workspaceSlug, clientId } = props;
  // hooks
  const { list, error, isLoadingMore, loadMore, reload } = useClientProposals(workspaceSlug, clientId);
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatTotal = useProposalTotal();
  const getVersionName = useVersionName();

  if (!list)
    return error ? <LoadErrorRow title={t("proposals.team.load_failed")} onRetry={reload} /> : <PortalListLoader />;
  if (!list.results.length)
    return (
      <EmptyStateCompact
        assetKey="proposal"
        title={t("proposals.team.client_empty")}
        description={t("proposals.team.client_empty_text")}
        rootClassName="rounded-lg border border-subtle py-8"
      />
    );

  return (
    <div className="flex flex-col items-start gap-3">
      <ul className="flex w-full flex-col divide-y divide-subtle rounded-lg border border-subtle">
        {list.results.map((row) => (
          <li key={row.id}>
            <Link
              href={getProposalPath(workspaceSlug, row.deal_id, row.id)}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 -outline-offset-2 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 text-body-sm-medium break-words text-primary">
                    {row.title || row.deal_name}
                  </span>
                  <ProposalStateBadge state={row.state} />
                </span>
                <span className="text-caption-md-regular break-words text-tertiary">
                  {[getVersionName(row), row.title && row.deal_name !== row.title && row.deal_name]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="text-body-sm-regular text-secondary tabular-nums">
                {[row.sent_at && formatDay(dayOf(row.sent_at), true), formatTotal(row, row.total)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {list.results.length < list.total && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("proposals.portal.more")}
          loading={isLoadingMore}
          onClick={loadMore}
        />
      )}
    </div>
  );
});
