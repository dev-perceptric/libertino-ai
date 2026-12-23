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
import { useTranslation } from "@plane/i18n";
import type { TPriceUnit, TRateCard, TRateLine } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
// hooks
import { useRateCards } from "@/hooks/use-budgets";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { getDigits, useNumbers } from "../helper";
import { TextCell } from "../lines/text-cell";
import { usePriceChanges } from "./use-price-changes";

const budgetService = new BudgetService();

const WORKSPACE = "workspace";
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
  const [unit, setUnit] = useState<TPriceUnit>("hour");
  const [isAdding, setIsAdding] = useState(false);
  // refs
  const nameRef = useRef<HTMLInputElement>(null);
  // hooks
  const { save, readPrice } = usePriceChanges<TRateCard[]>(useCallback((data) => onChanged(data), [onChanged]));
  const { write, edit } = useNumbers();
  const { t } = useTranslation();
  // derived values
  const { client_id, currency, hourly_rate, lines } = card;
  const digits = getDigits(currency);
  const unitOptions = UNITS.map((value) => ({ value, label: t(`budgets.prices.${value}`) }));

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const amount = readPrice(price);
    if (!name.trim()) nameRef.current?.focus();
    if (!name.trim() || amount === undefined) return;
    setIsAdding(true);
    const data = { client_id, name: name.trim(), kind_id: null, unit, price: amount };
    if ((await save(budgetService.createRateLine(workspaceSlug, data))) === "saved") {
      setName("");
      setPrice("");
      nameRef.current?.focus();
    }
    setIsAdding(false);
  };

  const savePrice = async (
    text: string,
    send: (amount: string | null) => Promise<TRateCard[]>,
    isRequired: boolean
  ) => {
    if (!text && !isRequired) return save(send(null));
    const amount = readPrice(text);
    return amount === undefined ? "failed" : save(send(amount));
  };

  const updateLine = (line: TRateLine, data: Partial<Omit<TRateLine, "id">>) =>
    budgetService.updateRateLine(workspaceSlug, line.id, data);

  return (
    <div className="flex flex-col gap-4">
      {(client_id || lines.length > 0) && (
        <Table variant="table">
          <TableHeader>
            <TableRow>
              <TableHead pinned="none" label={t("budgets.line.name")} />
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
                    onSave={(text) =>
                      savePrice(text, (amount) => budgetService.setHourlyRate(workspaceSlug, client_id, amount), false)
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
                    onSave={(text) => savePrice(text, (amount) => updateLine(line, { price: amount ?? "0" }), true)}
                  />
                </TableCell>
                <TableCell pinned="none" padding="cell">
                  <span className="flex justify-end">
                    <IconButton
                      variant="ghost"
                      size="sm"
                      aria-label={t("budgets.prices.delete", { name: line.name })}
                      icon={<Icon icon={DeleteOutline} />}
                      onClick={() => void save(budgetService.deleteRateLine(workspaceSlug, line.id))}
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
            onChange={(e) => setPrice(e.target.value)}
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
    </div>
  );
}
