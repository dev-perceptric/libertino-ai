/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TDeal } from "@plane/types";
// components
import { useDealNames, useValueTexts } from "@/components/deals/helper";
import { NextStepText } from "@/components/deals/deal-facts";
import { newDealDialog } from "@/components/deals/opener";
// hooks
import { useDealStages, useDeals } from "@/hooks/use-deals";
// local imports
import { PortalListLoader, PortalLoadError } from "../portal/load-states";

const PAGE = 50;

type Props = { workspaceSlug: string; client: TClientCompany };

/** Everything that was ever offered to this client, as far as the reader can open it. */
export const ClientDeals = observer(function ClientDeals(props: Props) {
  const { workspaceSlug, client } = props;
  // states
  const [count, setCount] = useState(PAGE);
  // hooks
  const { data, error, mutate, isValidating } = useDeals(
    workspaceSlug,
    { state: "all", client: client.id },
    undefined,
    count
  );
  const { data: stages } = useDealStages(workspaceSlug);
  const names = useDealNames();
  const values = useValueTexts();
  const { t } = useTranslation();
  // derived values
  const isArchived = Boolean(client.archived_at);
  const openDialog = (): void => newDealDialog.open({ client: { id: client.id, name: client.name } });

  const renderDeal = (deal: TDeal) => {
    const stage = stages?.stages.find(({ id }) => id === deal.stage_id);
    return (
      <li key={deal.id} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 py-3 sm:grid-cols-[1fr_14rem_8rem]">
        <span className="flex min-w-0 flex-col">
          <Link
            href={`/${workspaceSlug}/deals/${deal.id}/`}
            className="self-start text-body-sm-medium break-words text-primary hover:underline"
          >
            {deal.name}
          </Link>
          <span className="text-body-xs-regular text-tertiary">
            {[values.short(deal), deal.owner?.name].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="text-body-xs-regular text-secondary max-sm:order-last max-sm:col-span-2">
          {deal.state === "open" && <NextStepText step={deal.next_step} />}
        </span>
        <span className="justify-self-end">
          {stage && <Badge variant="neutral" size="sm" label={names.stage(stage)} />}
        </span>
      </li>
    );
  };

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  if (!data.total)
    return (
      <EmptyStateCompact
        assetKey="project"
        title={t("contacts.client.no_deals")}
        actions={isArchived ? undefined : [{ label: t("deals.new"), variant: "secondary", onClick: openDialog }]}
        rootClassName="rounded-lg border border-subtle py-8"
      />
    );
  return (
    <div className="flex flex-col gap-3">
      {!isArchived && (
        <span className="self-end">
          <Button variant="primary" size="md" stretch="auto" label={t("deals.new")} onClick={openDialog} />
        </span>
      )}
      <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">{data.results.map(renderDeal)}</ul>
      {data.total > data.results.length && (
        <span className="self-center">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time.report.show_more")}
            loading={isValidating}
            onClick={() => setCount((current) => current + PAGE)}
          />
        </span>
      )}
    </div>
  );
});
