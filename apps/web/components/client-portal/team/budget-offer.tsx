/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// components
import { NewBudgetWizard } from "@/components/budgets/new-budget-wizard";
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import { useBudgets } from "@/hooks/use-budgets";
import { useMoneyAccess } from "@/hooks/use-money-access";

/** For a client with a number of hours a month: makes a budget of them, so both sides see what's left. */
export const BudgetOffer = observer(function BudgetOffer(props: {
  workspaceSlug: string;
  client: TClientCompany;
  onCreated: () => void;
}) {
  const { workspaceSlug, client, onCreated } = props;
  // The numbers the wizard started with. They're gone from the client as soon as the budget is there
  const [initial, setInitial] = useState<{ client_id: string; hours: number } | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const { data, canView } = useBudgets(workspaceSlug);
  // derived values
  const hours = client.monthly_hours;
  const hasRetainer = data?.budgets.some(
    ({ client_id, kind, state }) => client_id === client.id && kind === "retainer" && state === "active"
  );
  const isOffered = canView && seesAll && data && !hasRetainer && !client.archived_at && hours;

  return (
    <>
      {isOffered ? (
        <Banner
          size="md"
          variant="info"
          placement="inline"
          title={t("retainers.offer.title", { client: client.name, hours: formatDuration(Math.round(hours * 60)) })}
          actions={
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("retainers.offer.action")}
              onClick={() => {
                setInitial({ client_id: client.id, hours });
                setIsOpen(true);
              }}
            />
          }
        />
      ) : null}
      {initial && (
        <NewBudgetWizard
          workspaceSlug={workspaceSlug}
          initial={initial}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          onCreated={onCreated}
        />
      )}
    </>
  );
});
