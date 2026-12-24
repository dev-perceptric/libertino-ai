/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  AddOutline,
  ChevronDownOutline,
  ChevronUpOutline,
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  RefreshOutline,
} from "@makeplane/propel/icons";
import { DragHandle } from "@plane/blocks/common";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceLine, TInvoiceLinePayload } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { LineRow } from "@/components/budgets/lines/line-row";
import { TextCell } from "@/components/budgets/lines/text-cell";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useTaxRates } from "@/hooks/use-billing";
import { useElementWidth } from "@/hooks/use-element-width";
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { BillMoreDialog } from "./bill-more-dialog";
import { EditableText } from "./editable-text";
import { usePercent, useQuantity, useShowProblem } from "./helper";
import { LineDialog } from "./line-dialog";
import type { TDraft, TDraftResult } from "./use-draft";
import { getError } from "./use-draft";

// Under this, the fields of a line don't fit next to each other
const TABLE_MIN_WIDTH = 540;
const HEAD = "px-3 py-2 text-caption-md-medium text-tertiary";

/** The ids in a new order, with one of them above or below another. */
const moveId = (ids: string[], id: string, targetId: string, edge: "top" | "bottom"): string[] => {
  const rest = ids.filter((other) => other !== id);
  const place = rest.indexOf(targetId) + (edge === "top" ? 0 : 1);
  return [...rest.slice(0, place), id, ...rest.slice(place)];
};

/** The lines of a draft. Each part is changed right where it is, or all together in a dialog. */
export function DraftLines({ draft }: { draft: TDraft }) {
  const { workspaceSlug, invoice, save } = draft;
  const { lines, currency } = invoice;
  // states
  const [order, setOrder] = useState<readonly string[]>([]);
  const [edited, setEdited] = useState<TInvoiceLine | undefined>();
  const [removed, setRemoved] = useState<TInvoiceLine | undefined>();
  const [open, setOpen] = useState<"line" | "budget" | "remove" | undefined>();
  const [isRemoving, setIsRemoving] = useState(false);
  // hooks
  const { ref, width } = useElementWidth();
  const { data: rates } = useTaxRates(workspaceSlug);
  const showProblem = useShowProblem();
  const formatMoney = useMoney();
  const formatPercent = usePercent();
  const { formatQuantity } = useQuantity();
  const { read, edit } = useNumbers();
  const { t } = useTranslation();
  // derived values
  const isTable = width === undefined || width >= TABLE_MIN_WIDTH;
  const rows = [
    ...order.flatMap((id) => lines.filter((line) => line.id === id)),
    ...lines.filter(({ id }) => !order.includes(id)),
  ];

  const update = (line: TInvoiceLine, data: TInvoiceLinePayload): Promise<TDraftResult> =>
    save((version, isConfirmed) =>
      invoiceService.updateLine(
        workspaceSlug,
        invoice.id,
        line.id,
        { ...data, version, ...(isConfirmed && { is_confirmed: true }) },
        today()
      )
    );

  /** For what isn't typed in a field, so there's no place for the reason */
  const saveOrTell = async (change: (version: number) => Promise<TInvoice>): Promise<boolean> => {
    const error = getError(await save(change));
    if (error) showProblem({ error });
    return !error;
  };

  const arrange = async (lineIds: string[]) => {
    setOrder(lineIds);
    await saveOrTell((version) =>
      invoiceService.saveOrder(workspaceSlug, invoice.id, { line_ids: lineIds, version }, today())
    );
    setOrder([]);
  };

  const handleRemove = async () => {
    if (!removed) return;
    setIsRemoving(true);
    const isDone = await saveOrTell((version) =>
      invoiceService.removeLine(workspaceSlug, invoice.id, removed.id, version, today())
    );
    setIsRemoving(false);
    if (isDone) setOpen(undefined);
  };

  const openLine = (line: TInvoiceLine | undefined) => {
    setEdited(line);
    setOpen("line");
  };

  const checkNumber = (text: string) => (read(text) === undefined ? t("invoices.edit.invalid_number") : undefined);

  const getName = (line: TInvoiceLine) => line.text.split("\n")[0] || t("invoices.edit.line");

  const renderMenu = (line: TInvoiceLine) => {
    const place = rows.indexOf(line);
    const name = getName(line);
    const step = (by: -1 | 1) =>
      arrange(
        moveId(
          rows.map(({ id }) => id),
          line.id,
          rows[place + by].id,
          by < 0 ? "top" : "bottom"
        )
      );
    return (
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={t("invoices.edit.more", { name })}
              icon={<Icon icon={MoreHorizontalOutline} />}
            />
          }
        />
        <MenuContent side="bottom" align="end">
          <MenuItem
            icon={<Icon icon={EditOutline} />}
            label={t("invoices.edit.edit_line")}
            onClick={() => openLine(line)}
          />
          {line.is_hours && line.is_custom && (
            <MenuItem
              icon={<Icon icon={RefreshOutline} />}
              label={t("invoices.edit.follow")}
              onClick={() =>
                void saveOrTell((version) =>
                  invoiceService.updateLine(workspaceSlug, invoice.id, line.id, { amount: null, version }, today())
                )
              }
            />
          )}
          {place > 0 && (
            <MenuItem
              icon={<Icon icon={ChevronUpOutline} />}
              label={t("invoices.edit.move_up")}
              onClick={() => void step(-1)}
            />
          )}
          {place < rows.length - 1 && (
            <MenuItem
              icon={<Icon icon={ChevronDownOutline} />}
              label={t("invoices.edit.move_down")}
              onClick={() => void step(1)}
            />
          )}
          <MenuItem
            variant="danger"
            icon={<Icon icon={DeleteOutline} />}
            label={t("invoices.edit.remove")}
            onClick={() => {
              setRemoved(line);
              setOpen("remove");
            }}
          />
        </MenuContent>
      </Menu>
    );
  };

  /** What isn't in a column of its own. */
  const getFacts = (line: TInvoiceLine): string => {
    const rate = rates?.find(({ id }) => id === line.tax_rate_id);
    return [
      Number(line.discount) && `${t("invoices.document.discount")} ${formatPercent(line.discount)}`,
      rate ? rate.name : !line.tax_rate_id && rates?.length && t("invoices.edit.no_tax"),
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const renderBadges = (line: TInvoiceLine): ReactNode => (
    <>
      {line.is_over && <Badge variant="warning" size="sm" label={t("invoices.edit.over")} />}
      {line.is_hours && line.is_custom && <Badge variant="neutral" size="sm" label={t("invoices.edit.by_hand")} />}
    </>
  );

  const renderAmount = (line: TInvoiceLine) => (
    <TextCell
      label={`${getName(line)}: ${t("invoices.document.amount")}`}
      shown={formatMoney(line.amount, currency)}
      typed={edit(line.amount)}
      isNumber
      isStrong
      maxLength={16}
      check={checkNumber}
      onSave={(text) => update(line, { amount: read(text) })}
    />
  );

  const renderRow = (line: TInvoiceLine) => {
    const isTyped = !line.budget_id;
    const quantity = formatQuantity(line);
    const price = line.price === null ? "" : formatMoney(line.price, currency);
    return (
      <LineRow
        key={line.id}
        rowKey={line.id}
        canMove={rows.length > 1}
        onDrop={(id, target, edge) =>
          void arrange(
            moveId(
              rows.map((row) => row.id),
              id,
              target,
              edge
            )
          )
        }
      >
        {(setHandle) => (
          <>
            <td className="border-b border-subtle py-1 align-top">
              <span className="flex items-start">
                {rows.length > 1 && (
                  <span className="pt-1.5 pointer-coarse:hidden">
                    <DragHandle ref={setHandle} className="bg-transparent" />
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <EditableText
                    label={`${t("invoices.document.description")}: ${getName(line)}`}
                    value={line.text}
                    maxLength={2000}
                    check={(text) => (text ? undefined : t("invoices.edit.text_required"))}
                    onSave={(text) => update(line, { text })}
                  />
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pb-1.5 text-caption-md-regular text-tertiary empty:hidden">
                    {getFacts(line)}
                    {renderBadges(line)}
                  </span>
                </span>
              </span>
            </td>
            <td className="w-24 border-b border-subtle py-1 align-top">
              {isTyped ? (
                <TextCell
                  label={`${getName(line)}: ${t("invoices.document.quantity")}`}
                  shown={quantity}
                  typed={line.quantity ? edit(line.quantity) : ""}
                  isNumber
                  maxLength={12}
                  check={checkNumber}
                  onSave={(text) => update(line, { quantity: read(text) })}
                />
              ) : (
                <span className="block px-3 py-2.5 text-end text-body-xs-regular whitespace-nowrap text-secondary tabular-nums">
                  {quantity}
                </span>
              )}
            </td>
            <td className="w-28 border-b border-subtle py-1 align-top">
              {isTyped ? (
                <TextCell
                  label={`${getName(line)}: ${t("invoices.document.price")}`}
                  shown={price}
                  typed={line.price ? edit(line.price) : ""}
                  isNumber
                  maxLength={16}
                  check={checkNumber}
                  onSave={(text) => update(line, { price: read(text) })}
                />
              ) : (
                <span className="block px-3 py-2.5 text-end text-body-xs-regular whitespace-nowrap text-secondary tabular-nums">
                  {price}
                </span>
              )}
            </td>
            <td className="w-32 border-b border-subtle py-1 align-top">{renderAmount(line)}</td>
            <td className="w-8 border-b border-subtle py-2 align-top">{renderMenu(line)}</td>
          </>
        )}
      </LineRow>
    );
  };

  const renderTable = () => (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b-2 border-(--invoice-accent)">
          <th scope="col" className={cn(HEAD, "px-2 text-start")}>
            {t("invoices.document.description")}
          </th>
          <th scope="col" className={cn(HEAD, "text-end")}>
            {t("invoices.document.quantity")}
          </th>
          <th scope="col" className={cn(HEAD, "text-end")}>
            {t("invoices.document.price")}
          </th>
          <th scope="col" className={cn(HEAD, "text-end")}>
            {t("invoices.document.amount")}
          </th>
          <th scope="col">
            <span className="sr-only">{t("aria_labels.common.more_actions")}</span>
          </th>
        </tr>
      </thead>
      <tbody>{rows.map(renderRow)}</tbody>
    </table>
  );

  /** On a phone, a line opens all its fields at once. */
  const renderCards = () => (
    <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
      {rows.map((line) => (
        <li key={line.id} className="flex items-start gap-1 py-1">
          <button
            type="button"
            className="flex min-w-0 flex-1 flex-col gap-1 rounded-sm px-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
            onClick={() => openLine(line)}
          >
            <span className="flex w-full items-start justify-between gap-3 text-body-sm-regular text-primary">
              <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{line.text}</span>
              <span className="shrink-0 text-body-sm-medium tabular-nums">{formatMoney(line.amount, currency)}</span>
            </span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption-md-regular text-tertiary tabular-nums">
              {[
                [formatQuantity(line), line.price !== null && formatMoney(line.price, currency)]
                  .filter(Boolean)
                  .join(" × "),
                getFacts(line),
              ]
                .filter(Boolean)
                .join(" · ")}
              {renderBadges(line)}
            </span>
          </button>
          <span className="pt-1.5">{renderMenu(line)}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={ref} className="flex min-w-0 flex-col gap-3">
      {rows.length > 0 ? (
        (isTable ? renderTable : renderCards)()
      ) : (
        <p className="border-y border-subtle py-6 text-body-xs-regular text-tertiary">
          {t("invoices.document.no_lines")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={AddOutline} />}
          label={t("invoices.edit.add_line")}
          onClick={() => openLine(undefined)}
        />
        <Button
          variant="tertiary"
          size="md"
          stretch="auto"
          label={t("invoices.edit.add_budget")}
          onClick={() => setOpen("budget")}
        />
      </div>
      <LineDialog draft={draft} line={edited} isOpen={open === "line"} onClose={() => setOpen(undefined)} />
      <BillMoreDialog draft={draft} isOpen={open === "budget"} onClose={() => setOpen(undefined)} />
      <ConfirmDialog
        isOpen={open === "remove"}
        title={t("invoices.edit.remove_title")}
        content={t(`invoices.edit.remove_${removed?.is_expense ? "expense" : removed?.budget_id ? "hours" : "typed"}`)}
        primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("invoices.edit.remove") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isRemoving}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleRemove}
      />
    </div>
  );
}
