/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EUserPermissions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceBudget, TInvoiceGroup, TInvoicePayload } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { readPercent } from "@/components/billing-settings/percent";
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { today, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { DraftFiles } from "./draft-files";
import { useShowProblem } from "./helper";
import { InvoiceHistory } from "./invoice-history";
import type { TDraft } from "./use-draft";
import { getError } from "./use-draft";

const GROUPS: TInvoiceGroup[] = ["line", "work_item", "person", "week", "total"];

function BudgetFacts({ draft, budget }: { draft: TDraft; budget: TInvoiceBudget }) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [picked, setPicked] = useState<TInvoiceGroup>("line");
  const [isAsking, setIsAsking] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const showProblem = useShowProblem();
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const { t } = useTranslation();
  // derived values
  const { currency } = invoice;
  const isOver = Number(budget.left ?? 0) < 0;
  const facts: { label: string; value: string; isOver?: boolean }[] = [
    {
      label: t("invoices.side.agreed"),
      value: budget.agreed === null ? t("invoices.side.no_agreed") : formatMoney(budget.agreed, currency),
    },
    { label: t("invoices.side.invoiced"), value: formatMoney(budget.invoiced, currency) },
    {
      label: t(invoice.kind === "invoice" ? "invoices.side.this_invoice" : "invoices.credit_note"),
      value: formatMoney(budget.this_invoice, currency),
    },
    ...(budget.left === null
      ? []
      : [
          ...(Number(budget.extra)
            ? [{ label: t("invoices.side.extra"), value: formatMoney(budget.extra, currency) }]
            : []),
          {
            label: t(isOver ? "invoices.side.left_over" : "invoices.side.left"),
            value: formatMoney(String(Math.abs(Number(budget.left))), currency),
            isOver,
          },
        ]),
  ];

  const change = async (run: (version: number) => Promise<TInvoice>): Promise<boolean> => {
    setIsBusy(true);
    const error = getError(await save(run));
    setIsBusy(false);
    if (error) showProblem({ error });
    return !error;
  };

  const billOver = () =>
    change((version) =>
      // One after another, because each of them makes a new version
      budget.service_ids_over.reduce<Promise<TInvoice>>(
        async (before, serviceId) =>
          invoiceService.billOver(
            workspaceSlug,
            invoice.id,
            { service_id: serviceId, version: (await before).version },
            today()
          ),
        Promise.resolve({ ...invoice, version })
      )
    );

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0">
      <Link
        href={`/${workspaceSlug}/budgets/${budget.id}/`}
        className="w-fit rounded-xs text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {budget.name}
      </Link>
      <dl className="flex flex-col gap-1 text-body-xs-regular">
        {facts.map((fact) => (
          <div key={fact.label} className="flex justify-between gap-4">
            <dt className="text-tertiary">{fact.label}</dt>
            <dd className={cn("text-end tabular-nums", fact.isOver ? "text-danger-primary" : "text-primary")}>
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
      {budget.waiting_minutes > 0 && (
        <p className="text-body-xs-regular text-tertiary">
          {t("invoices.side.waiting", { hours: formatDuration(budget.waiting_minutes) })}
        </p>
      )}
      {budget.not_extra_anymore > 0 && (
        <p className="text-body-xs-regular text-tertiary">
          {t("invoices.side.not_extra", { hours: formatDuration(budget.not_extra_anymore) })}
        </p>
      )}
      {budget.over_minutes > 0 && (
        <div className="flex flex-col items-start gap-1.5">
          <p className="text-body-xs-regular text-tertiary">
            {t("invoices.side.over", { hours: formatDuration(budget.over_minutes) })}
          </p>
          {budget.service_ids_over.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("invoices.side.bill_over")}
              loading={isBusy}
              onClick={() => void billOver()}
            />
          )}
        </div>
      )}
      {budget.group_by && invoice.kind === "invoice" && (
        <SelectField
          size="md"
          label={t("invoices.group.label", { budget: budget.name })}
          options={GROUPS.map((value) => ({ value, label: t(`invoices.group.${value}`) }))}
          value={budget.group_by}
          onValueChange={(value) => {
            if (!value || value === budget.group_by) return;
            setPicked(value as TInvoiceGroup);
            setIsAsking(true);
          }}
        />
      )}
      <ConfirmDialog
        isOpen={isAsking}
        variant="primary"
        title={t("invoices.group.ask_title")}
        content={t("invoices.group.ask_description")}
        primaryButtonText={{ loading: t("invoices.group.ask_confirm"), default: t("invoices.group.ask_confirm") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setIsAsking(false)}
        handleSubmit={async () => {
          const isDone = await change((version) =>
            invoiceService.group(workspaceSlug, invoice.id, { budget_id: budget.id, by: picked, version }, today())
          );
          if (isDone) setIsAsking(false);
        }}
      />
    </li>
  );
}

const Details = observer(function Details({ draft }: { draft: TDraft }) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [discount, setDiscount] = useState("");
  const [discountError, setDiscountError] = useState<string | undefined>();
  const [isBusy, setIsBusy] = useState(false);
  // store hooks
  const {
    getUserDetails,
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  // hooks
  const showProblem = useShowProblem();
  const { edit } = useNumbers();
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // derived values
  const isInvoice = invoice.kind === "invoice";
  const shared = new Set(invoice.lines.map((line) => Number(line.discount)));
  const usual = shared.size === 1 && !shared.has(0) ? edit(String([...shared][0])) : "";
  const people = (workspaceMemberIds ?? []).flatMap((id) => {
    const member = getWorkspaceMemberDetails(id);
    const user = getUserDetails(id);
    const role = Number(member?.role ?? 0);
    const seesMoney =
      role === EUserPermissions.ADMIN || (role === EUserPermissions.MEMBER && member?.money_access !== "none");
    return user && seesMoney && member?.is_active !== false
      ? [{ value: id, label: `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim() || user.display_name }]
      : [];
  });
  // Someone who left still looks after it until it's given to somebody else
  const owners =
    invoice.owner_id && !people.some(({ value }) => value === invoice.owner_id)
      ? [...people, { value: invoice.owner_id, label: invoice.owner_name ?? "" }]
      : people;

  const update = async (data: TInvoicePayload): Promise<string | undefined> =>
    getError(await save((version) => invoiceService.update(workspaceSlug, invoice.id, { ...data, version }, today())));

  const updateOrTell = async (data: TInvoicePayload) => {
    const error = await update(data);
    if (error) showProblem({ error });
  };

  const applyDiscount = async () => {
    const percent = discount.trim() ? readPercent(discount) : "0";
    if (percent === undefined) return setDiscountError(t("invoices.edit.invalid_percent"));
    setIsBusy(true);
    const error = await update({ discount: percent });
    setIsBusy(false);
    setDiscountError(error);
    if (!error) setDiscount("");
  };

  return (
    <div className="flex flex-col gap-5">
      <SelectField
        size="md"
        label={t("invoices.side.owner")}
        placeholder={t("invoices.side.nobody")}
        options={owners}
        value={invoice.owner_id ?? undefined}
        onValueChange={(owner_id) =>
          owner_id && owner_id !== invoice.owner_id && void updateOrTell({ owner_id: String(owner_id) })
        }
      />
      {isInvoice && invoice.lines.length > 0 && (
        <form
          noValidate
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void applyDiscount();
          }}
        >
          <span className="min-w-0 flex-1">
            <InputField
              size="md"
              orientation="vertical"
              name="discount"
              inputMode="decimal"
              autoComplete="off"
              maxLength={8}
              label={t("invoices.side.discount")}
              placeholder={usual}
              hint={t("invoices.side.discount_hint")}
              value={discount}
              error={discountError}
              onChange={(e) => {
                setDiscount(e.target.value);
                setDiscountError(undefined);
              }}
            />
          </span>
          {/* Lines up with the field, above its hint */}
          <span className="self-start pt-6.5">
            <Button
              type="submit"
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("invoices.side.discount_apply")}
              loading={isBusy}
              disabled={!discount.trim() && !usual}
            />
          </span>
        </form>
      )}
      {isInvoice && Number(invoice.client_credit) > 0 && (
        <SwitchField
          size="md"
          switchSize="sm"
          label={t("payments.draft.credit")}
          description={t("payments.draft.credit_hint", {
            client: invoice.client_name,
            amount: formatMoney(invoice.client_credit ?? "0", invoice.currency),
          })}
          checked={invoice.uses_credit}
          onCheckedChange={(uses_credit) => void updateOrTell({ uses_credit })}
        />
      )}
      {invoice.may_use_credit && invoice.client_credit === null && (
        <p className="text-body-xs-regular text-secondary">
          {t("payments.draft.credit_unseen", { client: invoice.client_name })}
        </p>
      )}
      {isInvoice && invoice.lines.some(({ is_hours }) => is_hours) && (
        <SwitchField
          size="md"
          switchSize="sm"
          label={t("invoices.side.hours")}
          description={t("invoices.side.hours_hint")}
          checked={invoice.shows_hours ?? invoice.content.hours !== null}
          onCheckedChange={(shows_hours) => void updateOrTell({ shows_hours })}
        />
      )}
      <DraftFiles draft={draft} />
    </div>
  );
});

/** What belongs to a draft and isn't on the document itself. Nobody but the team sees it, except the files. */
export function DraftSide({ draft }: { draft: TDraft }) {
  const { budgets } = draft.invoice;
  // hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-6">
      {budgets.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-body-md-semibold text-primary">{t("invoices.side.budgets")}</h2>
          <ul className="flex flex-col divide-y divide-subtle border-b border-subtle">
            {budgets.map((budget) => (
              <BudgetFacts key={budget.id} draft={draft} budget={budget} />
            ))}
          </ul>
        </section>
      )}
      <section className="flex flex-col gap-4">
        <h2 className="text-body-md-semibold text-primary">{t("invoices.side.details")}</h2>
        <Details draft={draft} />
      </section>
      <InvoiceHistory
        workspaceSlug={draft.workspaceSlug}
        invoiceId={draft.invoice.id}
        currency={draft.invoice.currency}
      />
    </div>
  );
}
