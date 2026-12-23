/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// hooks
import { useMoneyAccess } from "@/hooks/use-money-access";
// local imports
import { ExpenseDialog } from "./expense-dialog";
import type { TOpenExpense } from "./expense-dialog";
import { ExpenseList } from "./expense-list";

type Props = {
  workspaceSlug: string;
  clientId: string;
  /** Not for a client in the archive */
  canAdd: boolean;
  /** The menu of the page opens the form too. */
  isAdding: boolean;
  onAdd: () => void;
  onClose: () => void;
};

/** What was bought for a client, on whichever budget it is. */
export const ClientExpenses = observer(function ClientExpenses(props: Props) {
  const { workspaceSlug, clientId, canAdd, isAdding, onAdd, onClose } = props;
  // states
  const [opened, setOpened] = useState<TOpenExpense | undefined>();
  // hooks
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const open: TOpenExpense | undefined = isAdding ? { place: { budget_id: null, client_id: clientId } } : opened;

  return (
    <div className="flex flex-col gap-4">
      {(canAdd || !seesAll) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-64 text-body-xs-regular text-tertiary">
            {!seesAll && t("expenses.list.only_yours")}
          </p>
          {canAdd && <Button variant="secondary" size="md" stretch="auto" label={t("expenses.add")} onClick={onAdd} />}
        </div>
      )}
      <ExpenseList
        workspaceSlug={workspaceSlug}
        filters={{ client: clientId }}
        onOpen={(expense) => setOpened({ expense })}
        empty={
          <EmptyStateCompact
            assetKey="estimate"
            title={t("expenses.list.empty_title")}
            rootClassName="rounded-lg border border-subtle py-8"
          />
        }
      />
      <ExpenseDialog
        workspaceSlug={workspaceSlug}
        open={open}
        onClose={() => {
          setOpened(undefined);
          onClose();
        }}
      />
    </div>
  );
});
