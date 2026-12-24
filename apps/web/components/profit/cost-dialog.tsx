/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { DeleteOutline, EditOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPersonCost, TPersonCostPayload, TPersonCosts } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { usePersonCosts } from "@/hooks/use-person-costs";
// services
import { ProfitService } from "@/services/profit.service";
// local imports
import type { TCostFormHandle } from "./cost-form";
import { CostForm } from "./cost-form";

const profitService = new ProfitService();

type Props = { workspaceSlug: string; userId: string; name: string };

function CostDialogBody(props: Props & { onClose: () => void }) {
  const { workspaceSlug, userId, name, onClose } = props;
  // states
  const [editedId, setEditedId] = useState<string | undefined>();
  const [deleted, setDeleted] = useState<TPersonCost | undefined>();
  const [isAsking, setIsAsking] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  // A new form after each cost that was added
  const [added, setAdded] = useState(0);
  const [isClosing, setIsClosing] = useState(false);
  // refs
  const editFormRef = useRef<TCostFormHandle>(null);
  const addFormRef = useRef<TCostFormHandle>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // hooks
  const { data, error, mutate, show } = usePersonCosts(workspaceSlug);
  const formatMoney = useMoney();
  const formatDay = useDay();
  const { t } = useTranslation();
  // derived values
  const person = data?.people.find(({ user_id }) => user_id === userId);
  const costs = person?.costs ?? [];
  const canEdit = data?.can_edit ?? false;

  const describe = ({ amount, currency, starts_on }: TPersonCost) => {
    const money = formatMoney(amount, currency);
    return starts_on
      ? t("profit.costs.row", { amount: money, date: formatDay(starts_on) })
      : t("profit.costs.row_start", { amount: money });
  };

  const save = async (request: Promise<TPersonCosts>) => {
    show(await request);
    setToast({ type: "success", title: t("profit.costs.saved") });
  };

  // Each of these takes away the button that was pressed, so the focus goes to what's there next
  const handleAdd = async (payload: TPersonCostPayload) => {
    await save(profitService.addCost(workspaceSlug, { ...payload, user_id: userId }));
    flushSync(() => setAdded((count) => count + 1));
    addFormRef.current?.focus();
  };

  const startEdit = (id: string) => {
    flushSync(() => setEditedId(id));
    editFormRef.current?.focus();
  };

  const stopEdit = (id: string) => {
    flushSync(() => setEditedId(undefined));
    listRef.current?.querySelector<HTMLButtonElement>(`[data-cost="${id}"] button`)?.focus();
  };

  /** What's typed is meant to count, also without a press on "Add". */
  const handleDone = async () => {
    setIsClosing(true);
    const isSaved =
      ((await editFormRef.current?.saveIfTyped()) ?? true) && ((await addFormRef.current?.saveIfTyped()) ?? true);
    setIsClosing(false);
    if (isSaved) onClose();
  };

  const handleDelete = async () => {
    if (!deleted) return;
    setIsDeleting(true);
    try {
      show(await profitService.removeCost(workspaceSlug, deleted.id));
      setToast({ type: "success", title: t("profit.costs.deleted") });
      setIsAsking(false);
    } catch (e) {
      showTimeError(t("budgets.failed"), e, t("client_portal.common.try_again"));
    }
    setIsDeleting(false);
  };

  const handleSwitch = async (isOn: boolean) => {
    setIsSwitching(true);
    try {
      show(await profitService.letPeopleSeeOwn(workspaceSlug, isOn));
    } catch (e) {
      showTimeError(t("budgets.failed"), e, t("client_portal.common.try_again"));
    }
    setIsSwitching(false);
  };

  const renderCosts = () => {
    if (error && !data) return <PortalLoadError onRetry={() => void mutate()} />;
    if (data === undefined) return <PortalListLoader />;
    if (!costs.length)
      return (
        <p className="text-body-sm-regular text-secondary">
          {t(canEdit ? "profit.costs.none" : "profit.costs.none_mine")}
        </p>
      );
    return (
      <ul ref={listRef} className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
        {costs.map((cost) => {
          const text = describe(cost);
          if (cost.id === editedId)
            return (
              <li key={cost.id} className="p-4">
                <CostForm
                  ref={editFormRef}
                  currency={data?.currency ?? cost.currency}
                  weeklyHours={person?.weekly_hours ?? 0}
                  cost={cost}
                  isFirst={false}
                  onSave={async (payload) => {
                    await save(profitService.updateCost(workspaceSlug, cost.id, payload));
                    stopEdit(cost.id);
                  }}
                  onCancel={() => stopEdit(cost.id)}
                />
              </li>
            );
          return (
            <li key={cost.id} data-cost={cost.id} className="flex min-h-11 items-center gap-1 py-1 pr-2 pl-4">
              <span className="min-w-0 flex-1 text-body-sm-regular break-words text-primary tabular-nums">{text}</span>
              {canEdit && (
                <>
                  <IconButton
                    variant="ghost"
                    size="md"
                    aria-label={t("profit.costs.edit", { cost: text })}
                    icon={<Icon icon={EditOutline} />}
                    onClick={() => startEdit(cost.id)}
                  />
                  <IconButton
                    variant="ghost"
                    size="md"
                    aria-label={t("profit.costs.remove", { cost: text })}
                    icon={<Icon icon={DeleteOutline} />}
                    onClick={() => {
                      setDeleted(cost);
                      setIsAsking(true);
                    }}
                  />
                </>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <>
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{canEdit ? t("profit.costs.title", { name }) : t("profit.costs.mine")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-6">
            {renderCosts()}
            {canEdit && data && (
              <section className="flex flex-col gap-3">
                {costs.length > 0 && (
                  <h3 className="text-body-sm-semibold text-primary">{t("profit.costs.add_new")}</h3>
                )}
                <CostForm
                  key={added}
                  ref={addFormRef}
                  currency={data.currency}
                  weeklyHours={person?.weekly_hours ?? 0}
                  isFirst={!costs.length}
                  onSave={handleAdd}
                />
              </section>
            )}
            {data?.can_change_settings && (
              <SwitchField
                switchSize="md"
                size="lg"
                label={t("profit.costs.see_own")}
                description={t("profit.costs.see_own_about")}
                checked={data.people_see_own ?? false}
                disabled={isSwitching}
                onCheckedChange={(isOn) => void handleSwitch(isOn)}
              />
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("dashboards.done")}
          loading={isClosing}
          onClick={() => void handleDone()}
        />
      </DialogActions>
      <ConfirmDialog
        isOpen={isAsking}
        title={t("profit.costs.delete_title")}
        content={t("profit.costs.delete_about")}
        primaryButtonText={{ loading: t("budgets.remove.action"), default: t("budgets.remove.action") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setIsAsking(false)}
        handleSubmit={handleDelete}
      />
    </>
  );
}

/** What an hour of someone costs, now and before. People who only see their own can't change anything. */
export function CostDialog(props: Props & { isOpen: boolean; onClose: () => void }) {
  const { isOpen, ...bodyProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) bodyProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <CostDialogBody {...bodyProps} />
      </DialogContent>
    </Dialog>
  );
}
