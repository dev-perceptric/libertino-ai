/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { TimeEntriesTable } from "@/components/time-tracking/entries-table";
import { MoreEntries } from "@/components/time-tracking/more-entries";
import { SendBack, useCanSendBack } from "@/components/week-review/send-back";
// hooks
import { useBudgetTime } from "@/hooks/use-budgets";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { MoveEntriesDialog } from "./move-entries-dialog";
import { PickedBar } from "./picked-bar";
import type { TBudgetChanges } from "./use-budget-changes";

const budgetService = new BudgetService();

const PAGE = 50;
// The most entries the server puts on a line at once
const MAX_PLACED = 500;

type Props = { workspaceSlug: string; budget: TBudgetDetail; changes: TBudgetChanges };

/** The time on this budget, and the hours in its project that landed nowhere. */
export function BudgetTime(props: Props) {
  const { workspaceSlug, budget } = props;
  // states
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<string[]>([]);
  const [isMoving, setIsMoving] = useState(false);
  // refs
  const headingRef = useRef<HTMLHeadingElement>(null);
  // hooks
  const { data, error, isValidating, mutate } = useBudgetTime(
    workspaceSlug,
    budget.id,
    "time",
    limit,
    budget.period?.id
  );
  const { t } = useTranslation();
  // derived values
  const getClientName = () => budget.client_name;
<<<<<<< HEAD
  // derived values
  const canSendBack = useCanSendBack(workspaceSlug, budget.owner_id);
=======
  const canMove = budget.can_edit && budget.state === "active";
  // Entries that are gone in the meantime don't count
  const picked = selected.filter((id) => data?.entries.some((entry) => entry.id === id));
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a

  return (
    <div className="flex flex-col gap-8">
      {budget.unplaced_minutes > 0 && <UnplacedTime {...props} onPlaced={() => headingRef.current?.focus()} />}
      <section className="flex flex-col gap-3">
        {/* Always here, because the focus comes to it after time was placed */}
        <h2 ref={headingRef} tabIndex={-1} className="text-body-md-semibold text-primary outline-none">
          {t("budgets.tabs.time")}
        </h2>
        <PickedBar count={picked.length} onClear={() => setSelected([])}>
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("budget_actions.move_action")}
            onClick={() => setIsMoving(true)}
          />
        </PickedBar>
        {data ? (
          data.entries.length > 0 ? (
            <TimeEntriesTable
              workspaceSlug={workspaceSlug}
              entries={data.entries}
              getClientName={getClientName}
              selection={canMove ? { selected: picked, onChange: setSelected } : undefined}
              isInBudget
              asksApproval={budget.waiting_minutes > 0}
              renderExtra={(entry) =>
                canSendBack && entry.approval === "waiting" && <SendBack workspaceSlug={workspaceSlug} entry={entry} />
              }
            />
          ) : (
            <p className="text-body-sm-regular text-tertiary">
              {t(budget.gets_time_by_itself ? "budgets.time.empty" : "budgets.time.empty_no_project")}
            </p>
          )
        ) : error ? (
          <PortalLoadError onRetry={() => void mutate()} />
        ) : (
          <PortalListLoader />
        )}
        {data && (
          <MoreEntries
            list={data}
            error={error}
            isLoading={isValidating}
            onMore={() => setLimit(limit + PAGE)}
            onRetry={() => void mutate()}
          />
        )}
      </section>
      <MoveEntriesDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        kind="time"
        ids={picked}
        isOpen={isMoving}
        onMoved={() => {
          setSelected([]);
          // The button that opened it is gone
          headingRef.current?.focus();
        }}
        onClose={() => setIsMoving(false)}
      />
    </div>
  );
}

function UnplacedTime(props: Props & { onPlaced: () => void }) {
  const { workspaceSlug, budget, changes, onPlaced } = props;
  // states
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<string[]>([]);
  const [lineId, setLineId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data, error, isValidating, mutate } = useBudgetTime(workspaceSlug, budget.id, "unplaced", limit);
  const { t } = useTranslation();
  // derived values
  const lines = budget.lines.filter((line) => !line.is_closed);
  const canPlace = budget.can_place_time && lines.length > 0;
  const nextStep = canPlace ? "unplaced_pick" : budget.can_place_time ? "unplaced_no_lines" : "unplaced_ask";
  const target = lineId ?? (lines.length === 1 ? lines[0].id : null);
  // Entries that are gone in the meantime don't count
  const picked = selected.filter((id) => data?.entries.some((entry) => entry.id === id));

  const handlePlace = async () => {
    if (!target) return;
    setIsSaving(true);
    for (let start = 0; start < picked.length; start += MAX_PLACED) {
      const entry_ids = picked.slice(start, start + MAX_PLACED);
      // One after another, and it stops at the first that fails. What's left stays selected
      // eslint-disable-next-line no-await-in-loop
      const saved = await changes.run((params) =>
        budgetService.placeTime(workspaceSlug, budget.id, { service_id: target, entry_ids }, params)
      );
      if (!saved) {
        setIsSaving(false);
        return;
      }
    }
    setIsSaving(false);
    setSelected([]);
    setToast({ type: "success", title: t("budgets.time.placed") });
    // The button can't be pressed anymore, or it's gone
    onPlaced();
  };

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-body-md-semibold text-primary">{t("budgets.time.unplaced_title")}</h2>
        <p className="text-body-sm-regular text-tertiary">
          {t("budgets.time.unplaced_description")} {t(`budgets.time.${nextStep}`)}
        </p>
      </div>
      {canPlace && (
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            size="md"
            width="fit"
            aria-label={t("budgets.line.label")}
            placeholder={t("budgets.time.pick_line")}
            options={lines.map(({ id, name }) => ({ value: id, label: name }))}
            value={target}
            onValueChange={setLineId}
          />
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("budgets.time.place", { count: picked.length })}
            loading={isSaving}
            disabled={picked.length === 0 || !target}
            onClick={() => void handlePlace()}
          />
        </div>
      )}
      <TimeEntriesTable
        workspaceSlug={workspaceSlug}
        entries={data.entries}
        getClientName={() => budget.client_name}
        selection={canPlace ? { selected: picked, onChange: setSelected } : undefined}
        isUnplaced
      />
      <MoreEntries
        list={data}
        error={error}
        isLoading={isValidating}
        onMore={() => setLimit(limit + PAGE)}
        onRetry={() => void mutate()}
      />
    </section>
  );
}
