/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@makeplane/propel/components/table";
import { MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TKindOfWork, TKindsOfWork } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// hooks
import { useKindsOfWork } from "@/hooks/use-budgets";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useNumbers } from "../helper";
import { TextCell } from "../lines/text-cell";
import { usePriceChanges } from "./use-price-changes";

const budgetService = new BudgetService();

/** Names for the kind of work, such as design. Old ones can be archived or merged, so reports stay whole. */
export function KindsOfWork(props: { workspaceSlug: string; currency: string }) {
  const { workspaceSlug, currency } = props;
  // states
  const [name, setName] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [merging, setMerging] = useState<TKindOfWork | undefined>();
  const [isMerging, setIsMerging] = useState(false);
  const [isMergeOpen, setIsMergeOpen] = useState(false);
  const [into, setInto] = useState<string | null>(null);
  // hooks
  const { data, error, mutate } = useKindsOfWork(workspaceSlug);
  const { save, read, checkPrice } = usePriceChanges<TKindsOfWork>(
    useCallback((saved) => void mutate(saved, { revalidate: false }), [mutate])
  );
  const { write, edit } = useNumbers();
  const { t } = useTranslation();

  const update = (kind: TKindOfWork, change: Partial<Pick<TKindOfWork, "name" | "price" | "is_archived">>) =>
    save(() => budgetService.updateKind(workspaceSlug, kind.id, change));

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsAdding(true);
    const kind = { name: name.trim(), price: null };
    if ((await save(() => budgetService.createKind(workspaceSlug, kind))) === "saved") setName("");
    setIsAdding(false);
  };

  const handleMerge = async () => {
    if (!merging || !into) return;
    setIsMerging(true);
    if ((await save(() => budgetService.mergeKind(workspaceSlug, merging.id, into))) === "saved") setIsMergeOpen(false);
    setIsMerging(false);
  };

  return (
    <section className="flex flex-col gap-4">
      <SettingsHeading
        variant="h5"
        title={t("budgets.prices.kinds")}
        description={t("budgets.prices.kinds_description")}
      />
      {data ? (
        <>
          {data.kinds.length > 0 && (
            <Table variant="table">
              <TableHeader>
                <TableRow>
                  <TableHead pinned="none" label={t("budgets.line.name")} />
                  <TableHead pinned="none" align="end" label={`${t("budgets.prices.kind_price")} (${currency})`} />
                  <TableHead pinned="none" label="" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.kinds.map((kind) => (
                  <TableRow key={kind.id}>
                    <TableCell pinned="none" padding="trigger">
                      <span className="flex min-w-40 items-center gap-2">
                        <TextCell
                          label={`${kind.name}: ${t("budgets.line.name")}`}
                          shown={kind.name}
                          typed={kind.name}
                          isStrong
                          maxLength={80}
                          onSave={async (text) => (text ? update(kind, { name: text }) : "dropped")}
                        />
                        {kind.is_archived && <Badge variant="neutral" size="sm" label={t("budgets.prices.archived")} />}
                      </span>
                    </TableCell>
                    <TableCell pinned="none" padding="trigger">
                      <TextCell
                        label={`${kind.name}: ${t("budgets.prices.kind_price")}`}
                        shown={write(kind.price, getDigits(currency))}
                        typed={edit(kind.price)}
                        placeholder="–"
                        isNumber
                        check={(text) => (text ? checkPrice(text) : undefined)}
                        onSave={(text) => update(kind, { price: text ? read(text) : null })}
                      />
                    </TableCell>
                    <TableCell pinned="none" padding="cell">
                      <span className="flex justify-end">
                        <Menu>
                          <MenuTrigger
                            render={
                              <IconButton
                                variant="ghost"
                                size="sm"
                                aria-label={t("budgets.line.more", { name: kind.name })}
                                icon={<Icon icon={MoreHorizontalOutline} />}
                              />
                            }
                          />
                          <MenuContent side="bottom" align="end">
                            <MenuItem
                              label={t(kind.is_archived ? "budgets.prices.restore" : "budgets.prices.archive")}
                              onClick={() => void update(kind, { is_archived: !kind.is_archived })}
                            />
                            {data.kinds.length > 1 && (
                              <MenuItem
                                label={t("budgets.prices.merge")}
                                onClick={() => {
                                  setMerging(kind);
                                  setInto(null);
                                  setIsMergeOpen(true);
                                }}
                              />
                            )}
                          </MenuContent>
                        </Menu>
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <form onSubmit={(e) => void handleAdd(e)} noValidate className="flex flex-wrap items-end gap-2">
            <span className="min-w-48 flex-1 sm:max-w-80">
              <InputField
                size="md"
                orientation="vertical"
                name="kind_name"
                autoComplete="off"
                label={t("budgets.line.name")}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </span>
            <Button
              type="submit"
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("budgets.prices.add_kind")}
              loading={isAdding}
              disabled={!name.trim()}
            />
          </form>
          <ConfirmDialog
            isOpen={isMergeOpen}
            variant="warning"
            title={t("budgets.prices.merge_title", { name: merging?.name ?? "" })}
            content={t("budgets.prices.merge_description")}
            primaryButtonText={{
              loading: t("budgets.prices.merge_action"),
              default: t("budgets.prices.merge_action"),
            }}
            secondaryButtonText={t("budgets.cancel")}
            isDisabled={!into}
            isSubmitting={isMerging}
            handleClose={() => setIsMergeOpen(false)}
            handleSubmit={handleMerge}
          >
            <SelectField
              size="lg"
              label={t("budgets.prices.merge_into")}
              placeholder={t("budgets.line.kind")}
              options={data.kinds
                .filter(({ id, is_archived }) => id !== merging?.id && !is_archived)
                .map((kind) => ({ value: kind.id, label: kind.name }))}
              value={into}
              onValueChange={setInto}
            />
          </ConfirmDialog>
        </>
      ) : error ? (
        <PortalLoadError onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      )}
    </section>
  );
}
