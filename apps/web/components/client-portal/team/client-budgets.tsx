/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import { observer } from "mobx-react";
// plane imports
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { AttentionBadge } from "@/components/budgets/attention-badge";
import { useHoursLabel } from "@/components/budgets/helper";
// hooks
import { useBudgets } from "@/hooks/use-budgets";
// local imports
import { PortalListLoader, PortalLoadError } from "../portal/load-states";

type Props = { workspaceSlug: string; clientId: string };

/** The budgets of this client that the reader can open. */
export const ClientBudgets = observer(function ClientBudgets(props: Props) {
  const { workspaceSlug, clientId } = props;
  // hooks
  const { data, error, mutate } = useBudgets(workspaceSlug);
  const getHoursLabel = useHoursLabel();
  const { t } = useTranslation();

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  const budgets = data.budgets.filter(({ client_id }) => client_id === clientId);
  if (!budgets.length)
    return (
      <EmptyStateCompact
        assetKey="estimate"
        title={t("contacts.client.no_budgets")}
        rootClassName="rounded-lg border border-subtle py-8"
      />
    );
  return (
    <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
      {budgets.map((budget) => (
        <li key={budget.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
          <span className="flex min-w-0 flex-col">
            <Link
              href={`/${workspaceSlug}/budgets/${budget.id}/`}
              className="self-start text-body-sm-medium break-words text-primary hover:underline"
            >
              {budget.name}
            </Link>
            <span className="text-body-xs-regular text-tertiary">
              {[budget.number, budget.project_name, budget.state === "finished" && t("budgets.list.finished")]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span className="text-body-xs-regular text-secondary tabular-nums">{getHoursLabel(budget)}</span>
            <AttentionBadge budget={budget} />
          </span>
        </li>
      ))}
    </ul>
  );
});
