/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  DialogActions,
  DialogBody,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { EUserPermissions } from "@plane/constants";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TExpense, TExpensePayer, TExpensePayload } from "@plane/types";
import { EXPENSE_PAYERS } from "@plane/types";
import { addMarkup } from "@plane/utils";
// components
import { ChoiceField } from "@/components/budgets/choice-field";
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { CurrencySelect } from "@/components/global/currency-select";
import { parseDay, showTimeError, today, toPayloadDate } from "@/components/time-tracking/helper";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUser, useUserProfile } from "@/hooks/store/user";
import { useBudgets, usePickedBudget } from "@/hooks/use-budgets";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { ExpenseService } from "@/services/expense.service";
import type { TRequestError } from "@/services/read-answer";
// local imports
import type { TPlace } from "./place-select";
import { PlaceSelect } from "./place-select";
import { ReceiptField } from "./receipt-field";

const expenseService = new ExpenseService();

const NO_LINE = "none";
const MAX_MARKUP = 1000;
const FULL = 100;

type TValues = TPlace & {
  text: string;
  vendor: string;
  /** As typed */
  amount: string;
  tax: string;
  net_amount: string;
  markup: string;
  /** Empty: what the budget or the workspace uses */
  currency: string;
  date: string;
  payer: TExpensePayer;
  /** Undefined: the server picks the only one there is */
  service_id: string | null | undefined;
  person_id: string | undefined;
  show_client: boolean;
};

type TErrors = Partial<Record<keyof TValues, string>>;

type Props = {
  workspaceSlug: string;
  expense?: TExpense;
  /** What a new one is for. */
  place?: Partial<TPlace>;
  onClose: () => void;
};

/** What was bought, with its receipt. It's saved first, and the receipt goes up after that. */
export const ExpenseForm = observer(function ExpenseForm(props: Props) {
  const { workspaceSlug, expense, place, onClose } = props;
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { data: user } = useUser();
  const { data: userProfile } = useUserProfile();
  const { workspace, getUserDetails } = useMember();
  // hooks
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const { read, edit } = useNumbers();
  const formatMoney = useMoney();
  const reload = useReloadTime();
  const { t } = useTranslation();
  // states
  const [values, setValues] = useState<TValues>(() => ({
    budget_id: expense?.budget?.id ?? place?.budget_id ?? null,
    client_id: expense ? (expense.budget ? null : (expense.client?.id ?? null)) : (place?.client_id ?? null),
    text: expense?.text ?? "",
    vendor: expense?.vendor ?? "",
    amount: edit(expense?.amount),
    tax: Number(expense?.tax) ? edit(expense?.tax) : "",
    net_amount: expense?.budget && expense.budget.currency !== expense.currency ? edit(expense.net_amount) : "",
    markup: Number(expense?.markup) ? edit(expense?.markup) : "",
    currency: expense?.currency ?? "",
    date: expense?.date ?? today(),
    payer: expense?.payer ?? "client",
    service_id: expense ? (expense.line?.id ?? null) : undefined,
    person_id: expense?.person?.id ?? user?.id,
    show_client: expense?.show_client ?? false,
  }));
  const [errors, setErrors] = useState<TErrors>({});
  // The one on the server. A new one gets here before its receipt is up
  const [saved, setSaved] = useState(expense);
  const [file, setFile] = useState<File | null>(null);
  const [isRemoved, setIsRemoved] = useState(false);
  const [progress, setProgress] = useState<number | undefined>();
  const [hasUploadFailed, setHasUploadFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // refs
  const formRef = useRef<HTMLFormElement>(null);
  // hooks that follow what was picked
  const { data: budget } = usePickedBudget(workspaceSlug, values.budget_id);
  const { data: budgetList } = useBudgets(workspaceSlug);
  // derived values
  const pickedBudget =
    budget ??
    budgetList?.budgets.find(({ id }) => id === values.budget_id) ??
    (expense?.budget?.id === values.budget_id ? expense?.budget : undefined);
  const budgetCurrency = pickedBudget?.currency;
  const currency = values.currency || budgetCurrency || currentWorkspace?.currency || "USD";
  const isBilled = values.payer === "client";
  const isOtherCurrency = Boolean(budgetCurrency && budgetCurrency !== currency);
  // Only people who see the money of the budget say what the client pays
  const seesBilling = Boolean(values.budget_id && isBilled && budget?.used !== undefined);
  const lines = (budget?.lines ?? []).filter(
    (line) => line.id === expense?.line?.id || (!line.is_closed && (!isBilled || line.billing === "cost"))
  );
  // A billed expense can only go on a line for costs
  const lineId = lines.some(({ id }) => id === values.service_id) ? values.service_id : undefined;
  const shownLine =
    lineId ?? (values.service_id === undefined && isBilled && lines.length === 1 ? lines[0].id : NO_LINE);
  const net = isOtherCurrency
    ? Number(read(values.net_amount))
    : Number(read(values.amount)) - Number(read(values.tax || "0"));
  const paid = addMarkup(net, Number(read(values.markup || "0")), getDigits(budgetCurrency ?? currency));
  const team = (workspace.workspaceMemberIds ?? []).flatMap((id) => {
    const member = workspace.getWorkspaceMemberDetails(id);
    const isTeam = member && Number(member.role) >= EUserPermissions.MEMBER && member.is_active !== false;
    const details = getUserDetails(id);
    return (isTeam && details) || id === expense?.person?.id
      ? [
          {
            value: id,
            label:
              `${details?.first_name ?? ""} ${details?.last_name ?? ""}`.trim() ||
              details?.display_name ||
              (expense?.person?.name ?? ""),
          },
        ]
      : [];
  });

  // Where to go on after a mistake, also when it's out of sight
  useEffect(() => {
    if (Object.keys(errors).length)
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus();
  }, [errors]);

  const change = (data: Partial<TValues>) => {
    setValues((current) => ({ ...current, ...data }));
    setErrors({});
  };

  const validate = (): TErrors => {
    const amount = Number(read(values.amount));
    const markup = Number(read(values.markup || "0"));
    return {
      ...(!values.text.trim() && { text: t("expenses.errors.text") }),
      ...(!(amount > 0) && { amount: t("expenses.errors.amount") }),
      ...(values.tax && read(values.tax) === undefined && { tax: t("expenses.errors.tax") }),
      ...(isOtherCurrency && !(Number(read(values.net_amount)) > 0) && { net_amount: t("expenses.errors.amount") }),
      ...(seesBilling && !(markup <= MAX_MARKUP) && { markup: t("expenses.errors.markup") }),
    };
  };

  const getPayload = (): TExpensePayload => ({
    budget_id: values.budget_id,
    ...(!values.budget_id && { client_id: values.client_id }),
    // Without its lines nothing says where it goes, and then the server keeps the one it's on
    ...(budget && shownLine !== NO_LINE && { service_id: shownLine }),
    // Without a pick the server looks for the only line there is
    ...(budget && shownLine === NO_LINE && values.service_id !== undefined && { service_id: null }),
    ...(seesAll && { person_id: values.person_id }),
    date: values.date,
    text: values.text.trim(),
    vendor: values.vendor.trim(),
    payer: values.payer,
    amount: read(values.amount) ?? "",
    tax: read(values.tax || "0") ?? "0",
    currency,
    ...(isOtherCurrency && { net_amount: read(values.net_amount) }),
    ...(seesBilling && { markup: read(values.markup || "0") ?? "0", show_client: values.show_client }),
  });

  /** True when there's nothing left to send. */
  const sendReceipt = async (to: TExpense): Promise<boolean> => {
    if (!file && !(isRemoved && to.has_receipt)) return true;
    setHasUploadFailed(false);
    try {
      if (file) {
        setProgress(0);
        await expenseService.uploadReceipt(workspaceSlug, to.id, file, ({ progress: part }) =>
          setProgress((part ?? 0) * FULL)
        );
      } else await expenseService.removeReceipt(workspaceSlug, to.id);
      return true;
    } catch (error) {
      setHasUploadFailed(true);
      setToast({
        type: "error",
        title: t("expenses.receipt.failed"),
        message: (error as TRequestError).error ?? t("client_portal.common.try_again"),
      });
      return false;
    } finally {
      setProgress(undefined);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // A dialog in a page with a form of its own
    e.stopPropagation();
    if (isSaving) return;
    const missing = validate();
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setIsSaving(true);
    try {
      const payload = getPayload();
      const answer = saved
        ? await expenseService.update(workspaceSlug, saved.id, payload)
        : await expenseService.create(workspaceSlug, payload);
      setSaved(answer);
      const isDone = await sendReceipt(answer);
      void reload();
      if (isDone) {
        setToast({ type: "success", title: t("expenses.saved") });
        onClose();
        return;
      }
    } catch (error) {
      const { field, error: message } = error as TRequestError;
      if (field && field in values && message) setErrors({ [field]: message });
      else showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
    }
    setIsSaving(false);
  };

  const handleDelete = async () => {
    if (!saved) return;
    setIsDeleting(true);
    try {
      await expenseService.remove(workspaceSlug, saved.id);
      void reload();
      setToast({ type: "success", title: t("expenses.deleted") });
      setIsAsking(false);
      onClose();
    } catch (error) {
      showTimeError(t("expenses.delete.failed"), error, t("client_portal.common.try_again"));
    }
    setIsDeleting(false);
  };

  const renderNumber = (field: "amount" | "tax" | "net_amount" | "markup", label: string, hint?: string) => (
    <InputField
      size="lg"
      orientation="vertical"
      name={field}
      inputMode="decimal"
      autoComplete="off"
      label={label}
      hint={hint}
      value={values[field]}
      error={errors[field]}
      onChange={(e) => change({ [field]: e.target.value })}
    />
  );

  return (
    <form ref={formRef} onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(expense ? "expenses.edit" : "expenses.add")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          {/* A picker is 288px at least by itself, more than there is next to another field */}
          <div className="flex flex-col gap-5 [&_.min-w-72]:min-w-0">
            <ReceiptField
              file={file}
              savedUrl={
                saved?.has_receipt && !isRemoved ? expenseService.receiptUrl(workspaceSlug, saved.id) : undefined
              }
              progress={progress}
              onPick={(picked) => {
                setFile(picked);
                setHasUploadFailed(false);
              }}
              onRemove={() => {
                if (file) setFile(null);
                else setIsRemoved(true);
                setHasUploadFailed(false);
              }}
            />
            {hasUploadFailed && (
              <p role="alert" className="-mt-3 text-body-xs-regular text-danger-primary">
                {t("expenses.receipt.failed")}
              </p>
            )}
            <InputField
              size="lg"
              orientation="vertical"
              name="text"
              autoComplete="off"
              label={t("expenses.fields.text")}
              placeholder={t("expenses.fields.text_placeholder")}
              maxLength={500}
              value={values.text}
              error={errors.text}
              onChange={(e) => change({ text: e.target.value })}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="vendor"
              autoComplete="off"
              label={t("expenses.fields.vendor")}
              maxLength={255}
              value={values.vendor}
              error={errors.vendor}
              onChange={(e) => change({ vendor: e.target.value })}
            />
            <div className="grid grid-cols-1 gap-x-3 gap-y-5 sm:grid-cols-2">
              {renderNumber("amount", t("expenses.fields.amount"))}
              <CurrencySelect
                label={t("budgets.list.currency")}
                value={currency}
                onChange={(code) => change({ currency: code })}
              />
              {renderNumber("tax", t("expenses.fields.tax"))}
              <fieldset className="flex min-w-0 flex-col">
                <legend className="mb-1.5 text-body-sm-medium text-primary">{t("expenses.fields.date")}</legend>
                <DateSelect
                  variant="select-lg"
                  className="w-full max-w-none"
                  value={parseDay(values.date)}
                  onChange={(date) => date && change({ date: toPayloadDate(date) })}
                  weekStartsOn={userProfile?.start_of_the_week}
                  placeholder={t("expenses.fields.date")}
                  icon={<CalendarOutline />}
                />
                {errors.date && (
                  <p role="alert" tabIndex={-1} className="mt-1.5 text-caption-md-regular text-danger-primary">
                    {errors.date}
                  </p>
                )}
              </fieldset>
            </div>
            <PlaceSelect
              workspaceSlug={workspaceSlug}
              value={values}
              current={expense}
              error={errors.budget_id ?? errors.client_id}
              onChange={(next) =>
                change({
                  ...next,
                  service_id: undefined,
                  // An amount that's typed already stays in the currency it was typed in
                  ...(values.amount.trim() && { currency }),
                })
              }
            />
            <ChoiceField<TExpensePayer>
              name="payer"
              label={t("expenses.payer.label")}
              options={EXPENSE_PAYERS.map((value) => ({
                value,
                label: t(`expenses.payer.${value}`),
                description: t(`expenses.payer.${value}_about`),
              }))}
              value={values.payer}
              onChange={(payer) => change({ payer })}
            />
            {values.budget_id &&
              isOtherCurrency &&
              renderNumber("net_amount", t("expenses.fields.net", { currency: budgetCurrency ?? "" }))}
            {values.budget_id && lines.length > 0 && (
              <SelectField
                size="lg"
                label={t("budgets.entry.line")}
                options={[
                  { value: NO_LINE, label: t("expenses.lines.none") },
                  ...lines.map(({ id, name }) => ({ value: id, label: name })),
                ]}
                value={shownLine}
                error={errors.service_id}
                onValueChange={(id) => change({ service_id: !id || id === NO_LINE ? null : id })}
              />
            )}
            {budget && isBilled && lines.length === 0 && (
              <p className="text-body-xs-regular text-secondary">{t("expenses.lines.no_cost_lines")}</p>
            )}
            {seesBilling && (
              <>
                {renderNumber(
                  "markup",
                  t("expenses.fields.markup"),
                  paid > 0 && budgetCurrency
                    ? t("expenses.fields.markup_result", { amount: formatMoney(paid, budgetCurrency) })
                    : undefined
                )}
                <CheckboxField
                  size="lg"
                  label={t("expenses.fields.show_client")}
                  description={t("expenses.fields.show_client_about")}
                  checked={values.show_client}
                  onCheckedChange={(isOn) => change({ show_client: isOn })}
                />
              </>
            )}
            {seesAll && (
              <SelectField
                size="lg"
                label={t("expenses.fields.person")}
                options={team}
                value={values.person_id ?? null}
                error={errors.person_id}
                onValueChange={(id) => id && change({ person_id: id })}
              />
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {expense && (
          <span className="me-auto">
            <Button
              variant="danger-outline"
              size="md"
              stretch="auto"
              label={t("budgets.remove.action")}
              disabled={isSaving}
              onClick={() => setIsAsking(true)}
            />
          </span>
        )}
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t(hasUploadFailed ? "client_portal.common.retry" : "budgets.save")}
          loading={isSaving}
        />
      </DialogActions>
      <ConfirmDialog
        isOpen={isAsking}
        title={t("expenses.delete.title")}
        content={saved?.has_receipt ? t("expenses.delete.about") : ""}
        primaryButtonText={{ loading: t("budgets.remove.action"), default: t("budgets.remove.action") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setIsAsking(false)}
        handleSubmit={handleDelete}
      />
    </form>
  );
});
