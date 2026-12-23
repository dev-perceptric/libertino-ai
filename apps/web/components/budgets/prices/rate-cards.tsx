/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@makeplane/propel/components/table";
import { DeleteOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TPriceUnit, TRateCard, TRateLine } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// hooks
import { useKindsOfWork, useRateCards } from "@/hooks/use-budgets";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useNumbers } from "../helper";
import { TextCell } from "../lines/text-cell";
import { RepricingDialog } from "../repricing-dialog";
import { usePriceChanges } from "./use-price-changes";

const budgetService = new BudgetService();

const WORKSPACE = "workspace";
const NO_KIND = "none";
const UNITS: TPriceUnit[] = ["hour", "day", "piece"];

/** The usual prices, for everyone and for each client. */
export function RateCards(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [cardId, setCardId] = useState(WORKSPACE);
  // hooks
  const { data: cards, error, mutate } = useRateCards(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const card = cards?.find(({ client_id }) => (client_id ?? WORKSPACE) === cardId) ?? cards?.[0];

  return (
    <section className="flex flex-col gap-4">
      <SettingsHeading title={t("budgets.prices.cards")} description={t("budgets.prices.cards_description")} />
      {cards && card ? (
        <>
          {cards.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <SelectField
                size="md"
                width="fit"
                label={t("budgets.prices.card_of")}
                hint={t("budgets.prices.client_first")}
                options={cards.map(({ client_id, client_name }) => ({
                  value: client_id ?? WORKSPACE,
                  label: client_name ?? t("budgets.prices.workspace_card"),
                }))}
                value={card.client_id ?? WORKSPACE}
                onValueChange={(id) => setCardId(id ?? WORKSPACE)}
              />
            </div>
          )}
          <CardTable
            key={card.client_id ?? WORKSPACE}
            workspaceSlug={workspaceSlug}
            card={card}
            onChanged={(data) => void mutate(data, { revalidate: false })}
          />
        </>
      ) : error ? (
        <PortalLoadError onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      )}
    </section>
  );
}

function CardTable(props: { workspaceSlug: string; card: TRateCard; onChanged: (cards: TRateCard[]) => void }) {
  const { workspaceSlug, card, onChanged } = props;
  // states
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [priceError, setPriceError] = useState<string | undefined>();
  const [kindId, setKindId] = useState<string | null>(null);
  const [unit, setUnit] = useState<TPriceUnit>("hour");
  const [isAdding, setIsAdding] = useState(false);
  const [deleting, setDeleting] = useState<TRateLine | undefined>();
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  // refs
  const nameRef = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  // hooks
  const { data: kindsOfWork } = useKindsOfWork(workspaceSlug);
  const { save, read, checkPrice, question } = usePriceChanges<TRateCard[]>(
    useCallback((data) => onChanged(data), [onChanged])
  );
  const { write, edit } = useNumbers();
  const { t } = useTranslation();
  // derived values
  const { client_id, currency, hourly_rate, lines } = card;
  const digits = getDigits(currency);
  const unitOptions = UNITS.map((value) => ({ value, label: t(`budgets.prices.${value}`) }));

  /** An archived kind only stays where it already is. */
  const getKindOptions = (current: string | null) => [
    { value: NO_KIND, label: t("budgets.line.no_kind") },
    ...(kindsOfWork?.kinds ?? [])
      .filter((kind) => !kind.is_archived || kind.id === current)
      .map((kind) => ({ value: kind.id, label: kind.name })),
  ];

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const amount = read(price);
    setPriceError(checkPrice(price));
    if (!name.trim() || amount === undefined) return;
    setIsAdding(true);
    const data = { client_id, name: name.trim(), kind_id: kindId, unit, price: amount };
    if ((await save(() => budgetService.createRateLine(workspaceSlug, data))) === "saved") {
      setName("");
      setPrice("");
      setKindId(null);
      nameRef.current?.focus();
    }
    setIsAdding(false);
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setIsBusy(true);
    const next = lines[lines.indexOf(deleting) + 1];
    const result = await save(() => budgetService.deleteRateLine(workspaceSlug, deleting.id));
    setIsBusy(false);
    setIsDeleteOpen(false);
    if (result !== "saved") return;
    // Its button is gone, so go on with the one after it
    requestAnimationFrame(() => {
      const button = next && tableRef.current?.querySelector<HTMLElement>(`[data-cell="${next.id}:delete"]`);
      (button || nameRef.current)?.focus();
    });
  };

  const updateLine = (line: TRateLine, data: Partial<Omit<TRateLine, "id">>) => () =>
    budgetService.updateRateLine(workspaceSlug, line.id, data);

  return (
    <div ref={tableRef} className="flex flex-col gap-4">
      {(client_id || lines.length > 0) && (
        <Table variant="table">
          <TableHeader>
            <TableRow>
              <TableHead pinned="none" label={t("budgets.line.name")} />
              <TableHead pinned="none" label={t("budgets.line.kind")} />
              <TableHead pinned="none" label={t("budgets.prices.per")} />
              <TableHead pinned="none" align="end" label={t("budgets.price_currency", { currency })} />
              <TableHead pinned="none" label="" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {client_id && (
              <TableRow>
                <TableCell pinned="none" padding="cell">
                  <span className="flex flex-col">
                    <span className="text-body-xs-medium text-primary">{t("budgets.prices.hourly_rate")}</span>
                    <span className="text-caption-md-regular text-tertiary">
                      {t("budgets.prices.hourly_rate_description")}
                    </span>
                  </span>
                </TableCell>
                <TableCell pinned="none" padding="cell" />
                <TableCell pinned="none" padding="cell">
                  <span className="text-body-xs-regular text-secondary">{t("budgets.prices.hour")}</span>
                </TableCell>
                <TableCell pinned="none" padding="trigger">
                  <TextCell
                    label={t("budgets.prices.hourly_rate")}
                    shown={write(hourly_rate, digits)}
                    typed={edit(hourly_rate)}
                    placeholder="–"
                    isNumber
                    check={(text) => (text ? checkPrice(text) : undefined)}
                    onSave={(text) =>
                      save((is_confirmed) =>
                        budgetService.setHourlyRate(workspaceSlug, {
                          client_id,
                          hourly_rate: text ? (read(text) ?? null) : null,
                          is_confirmed,
                        })
                      )
                    }
                  />
                </TableCell>
                <TableCell pinned="none" padding="cell" />
              </TableRow>
            )}
            {lines.map((line) => (
              <TableRow key={line.id}>
                <TableCell pinned="none" padding="trigger">
                  <TextCell
                    label={`${line.name}: ${t("budgets.line.name")}`}
                    shown={line.name}
                    typed={line.name}
                    isStrong
                    maxLength={200}
                    onSave={async (text) => (text ? save(updateLine(line, { name: text })) : "dropped")}
                  />
                </TableCell>
                <TableCell pinned="none" padding="trigger">
                  <SelectField
                    variant="ghost"
                    size="md"
                    width="fit"
                    aria-label={`${line.name}: ${t("budgets.line.kind")}`}
                    options={getKindOptions(line.kind_id)}
                    value={line.kind_id ?? NO_KIND}
                    onValueChange={(value) =>
                      value && void save(updateLine(line, { kind_id: value === NO_KIND ? null : value }))
                    }
                  />
                </TableCell>
                <TableCell pinned="none" padding="trigger">
                  <SelectField<TPriceUnit>
                    variant="ghost"
                    size="md"
                    width="fit"
                    aria-label={`${line.name}: ${t("budgets.prices.per")}`}
                    options={unitOptions}
                    value={line.unit}
                    onValueChange={(value) => value && void save(updateLine(line, { unit: value }))}
                  />
                </TableCell>
                <TableCell pinned="none" padding="trigger">
                  <TextCell
                    label={`${line.name}: ${t("budgets.line.price")}`}
                    shown={write(line.price, digits)}
                    typed={edit(line.price)}
                    isNumber
                    check={checkPrice}
                    onSave={(text) => save(updateLine(line, { price: read(text) }))}
                  />
                </TableCell>
                <TableCell pinned="none" padding="cell">
                  <span className="flex justify-end">
                    <IconButton
                      variant="ghost"
                      size="sm"
                      data-cell={`${line.id}:delete`}
                      aria-label={t("budgets.prices.delete", { name: line.name })}
                      icon={<Icon icon={DeleteOutline} />}
                      onClick={() => {
                        setDeleting(line);
                        setIsDeleteOpen(true);
                      }}
                    />
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <form onSubmit={(e) => void handleAdd(e)} noValidate className="flex flex-wrap items-end gap-2">
        <span className="min-w-48 flex-1">
          <InputField
            ref={nameRef}
            size="md"
            orientation="vertical"
            name="rate_name"
            autoComplete="off"
            label={t("budgets.line.name")}
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </span>
        <SelectField
          size="md"
          width="fit"
          label={t("budgets.line.kind")}
          options={getKindOptions(kindId)}
          value={kindId ?? NO_KIND}
          onValueChange={(value) => setKindId(!value || value === NO_KIND ? null : value)}
        />
        <SelectField<TPriceUnit>
          size="md"
          width="fit"
          label={t("budgets.prices.per")}
          options={unitOptions}
          value={unit}
          onValueChange={(value) => value && setUnit(value)}
        />
        <span className="w-32">
          <InputField
            size="md"
            orientation="vertical"
            name="rate_price"
            inputMode="decimal"
            autoComplete="off"
            label={t("budgets.price_currency", { currency })}
            value={price}
            error={priceError}
            onChange={(e) => {
              setPrice(e.target.value);
              setPriceError(undefined);
            }}
          />
        </span>
        <Button
          type="submit"
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("budgets.prices.add_price")}
          loading={isAdding}
          disabled={!name.trim() || !price.trim()}
        />
      </form>
      <RepricingDialog question={question} of="rate" />
      <ConfirmDialog
        isOpen={isDeleteOpen}
        title={t("budgets.line.remove_title", { name: deleting?.name ?? "" })}
        content={t("budgets.prices.remove_description")}
        primaryButtonText={{ loading: t("budgets.remove.action"), default: t("budgets.remove.action") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setIsDeleteOpen(false)}
        handleSubmit={handleDelete}
      />
    </div>
  );
}
