/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@makeplane/propel/components/table";
import {
  ChevronDownOutline,
  ArrowNarrowRightOutline,
  ChevronUpOutline,
  ClockOutline,
  DeleteOutline,
  EditOutline,
  LockOutline,
  MoreHorizontalOutline,
  ReceiptOutline,
} from "@makeplane/propel/icons";
import { DragHandle } from "@plane/blocks/common";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type {
  TBilling,
  TBudgetDetail,
  TBudgetLine,
  TBudgetLinePayload,
  TBudgetSection,
  TPriceUnit,
} from "@plane/types";
import { cn } from "@plane/utils";
// components
import { PlanDialog } from "@/components/planned-invoices/plan-dialog";
import { canHavePlan } from "@/components/planned-invoices/plan-list";
import { today, useDuration } from "@/components/time-tracking/helper";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// hooks
import { useInvoiceAccess } from "@/hooks/use-invoices";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useMoney, useNumbers } from "../helper";
import { CorrectionDialog } from "../retainer/correction-dialog";
import { MoveLineDialog } from "../move-line-dialog";
import { usePeriodName } from "../retainer/helper";
import { LineMonthNote } from "../retainer/line-month-note";
import { isMonthOver } from "../retainer/terms";
import type { TBudgetChanges, TSaveResult } from "../use-budget-changes";
import { withUpcoming } from "../use-budget-changes";
import type { TLineRow } from "./arrange";
import { moveRow, stepRow, toOrder, toRows } from "./arrange";
import { BILLINGS, changeBilling, UNITS } from "./billing-change";
import { LineDetailsDialog } from "./line-details-dialog";
import { LineRow } from "./line-row";
import { NewLine } from "./new-line";
import { TextCell } from "./text-cell";

const budgetService = new BudgetService();

type TNumberField = "quantity" | "price" | "discount" | "planned_minutes";

/** The number in a cell as plain text, and nothing when there is none. */
const canCorrectLine = (line: TBudgetLine) => Boolean(line.month) && line.billing === "hours";

const getNumber = (line: TBudgetLine, field: TNumberField) => {
  if (field === "planned_minutes") return line.planned_minutes === null ? "" : (line.planned_minutes / 60).toFixed(2);
  // No discount looks calmer than a column of zeros
  if (field === "discount") return Number(line.discount) ? (line.discount ?? "") : "";
  return line[field] ?? "";
};

type Props = { workspaceSlug: string; budget: TBudgetDetail; changes: TBudgetChanges };

/** What was agreed, line by line. Everything in the table can be typed over. */
export function LinesTable(props: Props) {
  const { workspaceSlug, budget, changes } = props;
  const { run, saveLine } = changes;
  // states
  const [detailsOf, setDetailsOf] = useState<string | undefined>();
  const [focusId, setFocusId] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<TBudgetLine | undefined>();
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [correcting, setCorrecting] = useState<string | undefined>();
  const [moving, setMoving] = useState<string | undefined>();
  const [planning, setPlanning] = useState<string | undefined>();
  // refs
  const tableRef = useRef<HTMLDivElement>(null);
  const newLineRef = useRef<HTMLInputElement>(null);
  // Each line as someone saw it when they started typing in it
  const seen = useRef(new Map<string, TBudgetLine>());
  // hooks
  const { t } = useTranslation();
  const { read, write, edit } = useNumbers();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getPeriodName = usePeriodName();
  // derived values
  const canEdit = budget.can_edit && budget.state !== "finished";
  // Months that are over keep what was agreed then
  const isPast = isMonthOver(budget, today());
  const canChange = canEdit && !isPast;
  const { canView: canSeeInvoices } = useInvoiceAccess(workspaceSlug);
  // Only people who see everything set hours by hand, and they can also give a budget to someone else
  const canCorrect = canEdit && budget.can_set_owner && Boolean(budget.period);
  const hasMenu = canChange || (canCorrect && budget.lines.some(canCorrectLine));
  const showsMoney = budget.used !== undefined;
  const isRetainer = budget.kind === "retainer";
  const rows = toRows(budget);
  const digits = getDigits(budget.currency);
  const columnCount = (showsMoney ? 8 : 5) + (hasMenu ? 1 : 0);

  // Move on to a line that was just made, or to the one after a line that's gone
  useEffect(() => {
    const cell = focusId && tableRef.current?.querySelector<HTMLElement>(`[data-cell="${focusId}"]`);
    if (!cell) return;
    cell.focus();
    // Typing replaces what's there, such as the name a new section starts with
    if (cell instanceof HTMLInputElement) cell.select();
    setFocusId(undefined);
  }, [focusId, budget]);

  const arrange = (next: TLineRow[] | undefined) => {
    if (!next || next === rows) return;
    void run((params) => budgetService.saveOrder(workspaceSlug, budget.id, toOrder(next), params));
  };

  const save = (line: TBudgetLine, change: Partial<TBudgetLinePayload>, getText: (row: TBudgetLine) => string) =>
    saveLine(seen.current.get(line.id) ?? line, change, getText);

  /** Where the focus goes when this row is gone: the next one, or the empty row under the last. */
  const getNextCell = (key: string) => {
    const next = rows[rows.findIndex((row) => row.key === key) + 1];
    return next ? `${next.key}:menu` : "new";
  };

  const checkNumber = (line: TBudgetLine, field: TNumberField, text: string) => {
    // A retainer always says how many hours a month it is
    const isOpen = !isRetainer && (line.billing === "hours" || line.billing === "not_billed");
    const isRequired = field === "quantity" && !isOpen;
    return (text ? read(text) === undefined : isRequired) ? t("budgets.line.invalid_number") : undefined;
  };

  const saveNumber = async (line: TBudgetLine, field: TNumberField, text: string): Promise<TSaveResult> => {
    const value = text ? (read(text) ?? null) : null;
    const change: Partial<TBudgetLinePayload> =
      field === "planned_minutes"
        ? { planned_minutes: value === null ? null : Math.round(Number(value) * 60) }
        : field === "discount"
          ? { discount: value ?? "0" }
          : { [field]: value };
    return save(line, change, (row) => write(getNumber(row, field)));
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setIsBusy(true);
    const nextCell = getNextCell(deleting.id);
    const saved = await run((params) => budgetService.deleteLine(workspaceSlug, budget.id, deleting.id, params));
    setIsBusy(false);
    setIsDeleteOpen(false);
    if (saved) setFocusId(nextCell);
  };

  const renderNumber = (line: TBudgetLine, field: TNumberField, label: string, isFixed = false) => {
    const value = getNumber(line, field);
    const isOpen = field === "quantity" && line.quantity === null;
    // Without a price of its own, a line counts with what the client usually pays
    const usual = field === "price" ? write(line.client_price, digits) : "";
    const shown = isOpen ? t("budgets.line.open_quantity") : write(value, field === "price" ? digits : undefined);
    if (!canChange || isFixed)
      return (
        <span className="block px-3 text-end text-body-xs-regular text-tertiary tabular-nums">
          {(line.billing === "not_billed" && (field === "price" || field === "discount") ? "" : shown || usual) || "–"}
        </span>
      );
    return (
      <TextCell
        label={`${line.name}: ${label}`}
        cellId={`${line.id}:${field}`}
        shown={shown}
        typed={edit(value)}
        placeholder={isOpen ? t("budgets.line.open_quantity") : usual || "–"}
        isNumber
        isPlanned={Boolean(line.upcoming) && getNumber(withUpcoming(line), field) !== value}
        onStart={() => seen.current.set(line.id, line)}
        check={(text) => checkNumber(line, field, text)}
        onSave={(text) => saveNumber(line, field, text)}
        onDone={() => newLineRef.current?.focus()}
      />
    );
  };

  /** In a retainer the fee, with what the client pays for extra hours under it. */
  const renderTotal = (total: string | null | undefined, extra: string | undefined, isStrong = false) => (
    <span className="flex flex-col items-end text-body-xs-medium text-primary tabular-nums">
      <span className={cn(isStrong && "text-body-xs-semibold")}>
        {total ? formatMoney(total, budget.currency) : "–"}
      </span>
      {Number(extra ?? 0) > 0 && (
        <span className="text-caption-md-regular text-tertiary">
          {t("retainers.answer.extra", { amount: formatMoney(extra ?? 0, budget.currency) })}
        </span>
      )}
    </span>
  );

  const renderMoves = (key: string) => (
    <>
      <MenuItem
        icon={<Icon icon={ChevronUpOutline} />}
        label={t("budgets.line.move_up")}
        disabled={!stepRow(rows, key, -1)}
        onClick={() => arrange(stepRow(rows, key, -1))}
      />
      <MenuItem
        icon={<Icon icon={ChevronDownOutline} />}
        label={t("budgets.line.move_down")}
        disabled={!stepRow(rows, key, 1)}
        onClick={() => arrange(stepRow(rows, key, 1))}
      />
      <MenuSeparator />
    </>
  );

  const renderCorrect = (line: TBudgetLine) => (
    <MenuItem
      icon={<Icon icon={ClockOutline} />}
      label={t("retainers.correction.action")}
      onClick={() => setCorrecting(line.id)}
    />
  );

  const renderMenu = (key: string, name: string, items: React.ReactNode) => (
    <TableCell pinned="none" padding="cell">
      <span className="flex justify-end">
        <Menu>
          <MenuTrigger
            render={
              <IconButton
                variant="ghost"
                size="sm"
                data-cell={`${key}:menu`}
                aria-label={t("budgets.line.more", { name })}
                icon={<Icon icon={MoreHorizontalOutline} />}
              />
            }
          />
          <MenuContent side="bottom" align="end">
            {items}
          </MenuContent>
        </Menu>
      </span>
    </TableCell>
  );

  const renderHandle = (setHandle: (element: HTMLElement | null) => void) =>
    canChange && (
      <span className="ps-1 pointer-coarse:hidden">
        <DragHandle ref={setHandle} className="bg-transparent" />
      </span>
    );

  const renderSection = (section: TBudgetSection) => (
    <LineRow
      key={section.id}
      rowKey={section.id}
      isTitle
      canMove={canChange}
      onDrop={(key, target, edge) => arrange(moveRow(rows, key, target, edge))}
    >
      {(setHandle) => (
        <>
          <TableCell pinned="none" padding="trigger" colSpan={columnCount - (canChange ? 1 : 0)}>
            <span className="flex items-center">
              {renderHandle(setHandle)}
              {canChange ? (
                <TextCell
                  label={t("budgets.line.section_name")}
                  cellId={`${section.id}:name`}
                  shown={section.name}
                  typed={section.name}
                  isStrong
                  maxLength={120}
                  onSave={async (name) => {
                    if (!name) return "dropped";
                    const saved = await run((params) =>
                      budgetService.updateSection(workspaceSlug, budget.id, section.id, { name }, params)
                    );
                    return saved ? "saved" : "failed";
                  }}
                  onDone={() => newLineRef.current?.focus()}
                />
              ) : (
                <span className="px-3 py-2 text-body-xs-medium text-primary">{section.name}</span>
              )}
            </span>
          </TableCell>
          {canChange &&
            renderMenu(
              section.id,
              section.name,
              <>
                {renderMoves(section.id)}
                <MenuItem
                  icon={<Icon icon={DeleteOutline} />}
                  label={t("budgets.line.delete_section")}
                  onClick={() => {
                    const nextCell = getNextCell(section.id);
                    void run((params) =>
                      budgetService.deleteSection(workspaceSlug, budget.id, section.id, params)
                    ).then((saved) => saved && setFocusId(nextCell));
                  }}
                />
              </>
            )}
        </>
      )}
    </LineRow>
  );

  const renderLine = (line: TBudgetLine) => {
    const isWork = line.billing === "hours" || line.billing === "not_billed";
    return (
      <LineRow
        key={line.id}
        rowKey={line.id}
        isDimmed={line.is_closed}
        canMove={canChange}
        onDrop={(key, target, edge) => arrange(moveRow(rows, key, target, edge))}
      >
        {(setHandle) => (
          <>
            <TableCell pinned="none" padding="trigger">
              <span className="flex min-w-56 flex-col">
                <span className="flex items-center">
                  {renderHandle(setHandle)}
                  {canChange ? (
                    <TextCell
                      label={`${line.name}: ${t("budgets.line.name")}`}
                      cellId={`${line.id}:name`}
                      shown={line.name}
                      typed={line.name}
                      isStrong
                      maxLength={200}
                      onStart={() => seen.current.set(line.id, line)}
                      check={(name) => (name ? undefined : t("budgets.line.name_required"))}
                      onSave={(name) => save(line, { name }, (row) => row.name)}
                      onDone={() => newLineRef.current?.focus()}
                    />
                  ) : (
                    <span className="flex-1 truncate px-3 py-2 text-body-xs-medium text-primary" title={line.name}>
                      {line.name}
                    </span>
                  )}
                  {(line.is_closed || line.has_ceiling) && (
                    <span className="shrink-0 pe-2">
                      <Badge
                        variant="neutral"
                        size="sm"
                        label={t(line.is_closed ? "budgets.left.closed" : "budgets.line.has_ceiling")}
                      />
                    </span>
                  )}
                </span>
                {isRetainer && (
                  <LineMonthNote
                    budget={budget}
                    line={line}
                    className={cn("max-w-80 pe-3 pb-1.5", canChange ? "ps-10 pointer-coarse:ps-3" : "ps-3")}
                  />
                )}
              </span>
            </TableCell>
            <TableCell pinned="none" padding="trigger">
              {canChange && showsMoney ? (
                <SelectField<TBilling>
                  variant="ghost"
                  size="md"
                  width="fit"
                  aria-label={`${line.name}: ${t("budgets.billing.label")}`}
                  options={BILLINGS.map((value) => ({ value, label: t(`budgets.billing.${value}`) }))}
                  value={line.billing}
                  onValueChange={(billing) => {
                    if (billing && billing !== line.billing)
                      void saveLine(line, changeBilling(line, billing, budget.currency), (row) =>
                        t(`budgets.billing.${row.billing}`)
                      );
                  }}
                />
              ) : (
                <span className="px-3 text-body-xs-regular whitespace-nowrap text-secondary">
                  {t(`budgets.billing.${line.billing}`)}
                </span>
              )}
            </TableCell>
            <TableCell pinned="none" padding="trigger">
              {renderNumber(line, "quantity", t("budgets.line.quantity"))}
            </TableCell>
            <TableCell pinned="none" padding="trigger">
              {canChange && UNITS[line.billing].length > 1 ? (
                <SelectField<TPriceUnit>
                  variant="ghost"
                  size="md"
                  width="fit"
                  aria-label={`${line.name}: ${t("budgets.unit.label")}`}
                  options={UNITS[line.billing].map((value) => ({ value, label: t(`budgets.unit.${value}`) }))}
                  value={line.unit}
                  onValueChange={(unit) => {
                    if (unit && unit !== line.unit)
                      void saveLine(line, { unit }, (row) => t(`budgets.unit.${row.unit}`));
                  }}
                />
              ) : (
                <span className="px-3 text-body-xs-regular text-secondary">{t(`budgets.unit.${line.unit}`)}</span>
              )}
            </TableCell>
            {showsMoney && (
              <>
                <TableCell pinned="none" padding="trigger">
                  <span className="block min-w-28">
                    {renderNumber(line, "price", t("budgets.line.price"), line.billing === "not_billed")}
                  </span>
                </TableCell>
                <TableCell pinned="none" padding="trigger">
                  {renderNumber(line, "discount", t("budgets.line.discount"), line.billing === "not_billed")}
                </TableCell>
              </>
            )}
            <TableCell pinned="none" padding="trigger">
              {renderNumber(
                line,
                "planned_minutes",
                t("budgets.line.planned"),
                isWork || line.unit !== "piece" || line.billing === "cost"
              )}
            </TableCell>
            {showsMoney && (
              <TableCell pinned="none" padding="cell" align="end">
                {renderTotal(line.month?.fee ?? line.total, line.month?.extra)}
              </TableCell>
            )}
            {!canChange &&
              hasMenu &&
              (canCorrectLine(line) ? (
                renderMenu(line.id, line.name, renderCorrect(line))
              ) : (
                <TableCell pinned="none" padding="cell" />
              ))}
            {canChange &&
              renderMenu(
                line.id,
                line.name,
                <>
                  <MenuItem
                    icon={<Icon icon={EditOutline} />}
                    label={t("budgets.line.details")}
                    onClick={() => setDetailsOf(line.id)}
                  />
                  {canCorrect && canCorrectLine(line) && renderCorrect(line)}
                  {showsMoney && canSeeInvoices && !isRetainer && canHavePlan(line) && (
                    <MenuItem
                      icon={<Icon icon={ReceiptOutline} />}
                      label={t("planned_invoices.plan.action")}
                      onClick={() => setPlanning(line.id)}
                    />
                  )}
                  {renderMoves(line.id)}
                  {/* What was agreed for a month of a retainer stays with it */}
                  {budget.kind !== "retainer" && (
                    <MenuItem
                      icon={<Icon icon={ArrowNarrowRightOutline} />}
                      label={t("budget_actions.move")}
                      onClick={() => setMoving(line.id)}
                    />
                  )}
                  <MenuItem
                    icon={<Icon icon={LockOutline} />}
                    label={t(line.is_closed ? "budgets.line.reopen" : "budgets.line.close")}
                    onClick={() =>
                      void saveLine(line, { is_closed: !line.is_closed }, (row) =>
                        row.is_closed ? t("budgets.left.closed") : ""
                      )
                    }
                  />
                  <MenuItem
                    variant="danger"
                    icon={<Icon icon={DeleteOutline} />}
                    label={t("budgets.line.delete")}
                    onClick={() => {
                      setDeleting(line);
                      setIsDeleteOpen(true);
                    }}
                  />
                </>
              )}
          </>
        )}
      </LineRow>
    );
  };

  const handleAddSection = async () => {
    const before = new Set(budget.sections.map(({ id }) => id));
    const saved = await run((params) =>
      budgetService.createSection(workspaceSlug, budget.id, { name: t("budgets.line.new_section") }, params)
    );
    const added = saved?.sections.find(({ id }) => !before.has(id));
    if (added) setFocusId(`${added.id}:name`);
  };

  return (
    <div ref={tableRef} className="flex flex-col gap-3">
      {canEdit && isPast && budget.period && (
        <p className="text-body-sm-regular text-tertiary">
          {t("retainers.switch.past", { period: getPeriodName(budget.period, budget.every) })}
        </p>
      )}
      <Table variant="table">
        <TableHeader>
          <TableRow>
            <TableHead pinned="none" label={t("budgets.line.name")} />
            <TableHead pinned="none" label={t("budgets.billing.label")} />
            <TableHead pinned="none" align="end" label={t("budgets.line.quantity")} />
            <TableHead pinned="none" label={t("budgets.unit.label")} />
            {showsMoney && (
              <>
                <TableHead
                  pinned="none"
                  align="end"
                  label={t("budgets.price_currency", { currency: budget.currency })}
                />
                <TableHead pinned="none" align="end" label={t("budgets.line.discount")} />
              </>
            )}
            <TableHead pinned="none" align="end" label={t("budgets.line.planned")} />
            {showsMoney && <TableHead pinned="none" align="end" label={t("budgets.line.total")} />}
            {hasMenu && <TableHead pinned="none" label="" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => ("section" in row ? renderSection(row.section) : renderLine(row.line)))}
          {canChange && (
            <TableRow>
              <TableCell pinned="none" padding="trigger" colSpan={columnCount}>
                <NewLine
                  workspaceSlug={workspaceSlug}
                  budget={budget}
                  changes={changes}
                  inputRef={newLineRef}
                  onContinue={(lineId) => setFocusId(`${lineId}:quantity`)}
                />
              </TableCell>
            </TableRow>
          )}
          {budget.lines.length > 1 && (
            <TableRow section>
              <TableCell pinned="none" padding="cell" colSpan={showsMoney ? 6 : 4}>
                <span className="text-body-xs-medium text-secondary">{t("budgets.line.totals")}</span>
              </TableCell>
              <TableCell pinned="none" padding="cell" align="end">
                <span className="text-body-xs-medium text-primary tabular-nums">
                  {budget.planned_minutes === null ? "–" : formatDuration(budget.planned_minutes)}
                </span>
              </TableCell>
              {showsMoney && (
                <TableCell pinned="none" padding="cell" align="end">
                  {renderTotal(budget.period?.fee ?? budget.total, budget.period?.extra, true)}
                </TableCell>
              )}
              {hasMenu && <TableCell pinned="none" padding="cell" />}
            </TableRow>
          )}
        </TableBody>
      </Table>
      {canChange && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("budgets.line.add_section")}
            onClick={() => void handleAddSection()}
          />
        </span>
      )}
      <LineDetailsDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        line={budget.lines.find(({ id }) => id === detailsOf)}
        changes={changes}
        onClose={() => setDetailsOf(undefined)}
      />
      <MoveLineDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        line={budget.lines.find(({ id }) => id === moving)}
        onClose={() => setMoving(undefined)}
      />
      <PlanDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        line={budget.lines.find(({ id }) => id === planning)}
        onClose={() => setPlanning(undefined)}
      />
      <CorrectionDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        line={budget.lines.find(({ id }) => id === correcting)}
        changes={changes}
        onClose={() => setCorrecting(undefined)}
      />
      <ConfirmDialog
        isOpen={isDeleteOpen}
        title={t("budgets.line.remove_title", { name: deleting?.name ?? "" })}
        content={t("budgets.line.remove_description")}
        primaryButtonText={{ loading: t("budgets.line.delete"), default: t("budgets.line.delete") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setIsDeleteOpen(false)}
        handleSubmit={handleDelete}
      />
    </div>
  );
}
