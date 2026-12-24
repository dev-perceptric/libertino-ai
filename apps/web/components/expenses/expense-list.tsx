/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TExpense, TExpenseFilters } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useExpenses } from "@/hooks/use-expenses";
// local imports
import { ExpensesTable } from "./expenses-table";

const PAGE = 50;

type Props = {
  workspaceSlug: string;
  filters: TExpenseFilters;
  isInBudget?: boolean;
  selection?: { selected: string[]; onChange: (ids: string[]) => void };
  problems?: Record<string, string>;
  onOpen: (expense: TExpense) => void;
  /** What to say when there's none. */
  empty: ReactNode;
};

/** A list of expenses with a button for the next ones. Give it another `key` for other filters. */
export function ExpenseList(props: Props) {
  const { workspaceSlug, filters, empty, selection, ...tableProps } = props;
  const [count, setCount] = useState(PAGE);
  // hooks
  const { data, error, isValidating, mutate } = useExpenses(workspaceSlug, filters, count);
  const { t } = useTranslation();

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  if (!data.results.length) return empty;
  // Ones that are gone in the meantime don't count
  const picked = selection?.selected.filter((id) => data.results.some((expense) => expense.id === id)) ?? [];
  return (
    <div className="flex flex-col gap-3">
      <ExpensesTable
        {...tableProps}
        workspaceSlug={workspaceSlug}
        expenses={data.results}
        isOneClient={Boolean(filters.client)}
        selection={selection && { ...selection, selected: picked }}
      />
      {error && !isValidating ? (
        <PortalLoadError onRetry={() => void mutate()} />
      ) : (
        data.results.length < data.total && (
          <span className="self-center">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("time.report.show_more")}
              loading={isValidating}
              onClick={() => setCount(count + PAGE)}
            />
          </span>
        )
      )}
    </div>
  );
}
