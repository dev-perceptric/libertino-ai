/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// components
import { useMoney } from "@/components/budgets/helper";
// hooks
import { usePersonCosts } from "@/hooks/use-person-costs";
// local imports
import { CostDialog } from "./cost-dialog";

/** What an hour of someone costs today. Without access to any cost it stays empty. */
export const CostColumn = observer(function CostColumn(props: { workspaceSlug: string; userId: string }) {
  const { workspaceSlug, userId } = props;
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { data } = usePersonCosts(workspaceSlug);
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // derived values
  const person = data?.people.find(({ user_id }) => user_id === userId);

  if (!data || !person) return null;
  const { current } = person;
  const amount = current ? formatMoney(current.amount, current.currency) : undefined;
  const shown = amount ?? (data.can_edit ? t("profit.costs.add") : undefined);
  const label = data.can_edit ? t("profit.costs.title", { name: person.name }) : t("profit.costs.mine");

  return (
    <>
      <Button
        variant="ghost"
        size="md"
        stretch="auto"
        label={shown ?? "–"}
        aria-label={shown ? `${shown}: ${label}` : label}
        onClick={() => setIsOpen(true)}
      />
      <CostDialog
        workspaceSlug={workspaceSlug}
        userId={userId}
        name={person.name}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
      />
    </>
  );
});
