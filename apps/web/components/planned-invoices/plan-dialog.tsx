/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { AddOutline, DeleteOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine, TPaymentPlan, TPlanPartWhen } from "@plane/types";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
import { useShowProblem } from "@/components/invoices/helper";
import { DayField } from "@/components/payments/day-field";
// hooks
import useDebounce from "@/hooks/use-debounce";
import { useReloadDeals } from "@/hooks/use-deals";
import { useMilestones } from "@/hooks/use-milestones";
import { plannedInvoicesService, usePaymentPlan } from "@/hooks/use-planned-invoices";
// local imports
import type { TDraftPart } from "./plan-parts";
import { MOST_PARTS, newPart, toDraftParts, toPayload } from "./plan-parts";

const CHECK_DELAY_MS = 300;
const WHENS: TPlanPartWhen[] = ["click", "date", "milestone"];
const EQUAL_COUNTS = [2, 3, 4, 5, 6, 8, 10, 12, 24];
const FIRST_EQUAL = 3;
const HALVES = ["50", "25", "25"];

type TStart = "halves" | "at_the_end" | "equal";

type TFormProps = {
  workspaceSlug: string;
  budget: Pick<TBudgetDetail, "id" | "project_id">;
  line: Pick<TBudgetLine, "id" | "name" | "total">;
  onSaved: (plan: TPaymentPlan) => void;
  onClose: () => void;
};

const PlanForm = observer(function PlanForm(props: TFormProps & { plan: TPaymentPlan }) {
  const { workspaceSlug, budget, line, plan, onSaved, onClose } = props;
  const { price, currency } = plan;
  // hooks
  const { t } = useTranslation();
  const { read, edit } = useNumbers();
  const formatMoney = useMoney();
  const showProblem = useShowProblem();
  const { data: milestones } = useMilestones(workspaceSlug, budget.project_id ?? undefined);

  const makeStart = (start: Exclude<TStart, "equal">): TDraftPart[] => {
    const texts = (["first", "middle", "last"] as const).map((name) => t(`planned_invoices.plan.${name}_text`));
    if (start === "at_the_end") return [newPart({ text: texts[2], value: "100" })];
    return HALVES.map((value, index) => newPart({ text: texts[index], value }));
  };

  // states
  const [parts, setParts] = useState(() => (plan.parts.length ? toDraftParts(plan, edit) : makeStart("halves")));
  const [start, setStart] = useState<TStart | undefined>(plan.parts.length ? undefined : "halves");
  const [count, setCount] = useState(FIRST_EQUAL);
  const [isChecked, setIsChecked] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isRemoveOpen, setIsRemoveOpen] = useState(false);
  // derived values
  const hasBilled = parts.some(({ locked }) => locked);
  const payload = toPayload(parts, read);
  // Only the amounts are worked out here. What's still empty is said when someone saves
  const asked = JSON.stringify(
    payload?.map((part, index) => (parts[index].locked ? part : { ...part, text: "-", when: "click" }))
  );
  const settled = useDebounce(asked, CHECK_DELAY_MS);
  const {
    data: worked,
    error: checkError,
    isLoading,
  } = useSWR<TPaymentPlan, { error?: string }>(
    settled ? `PAYMENT_PLAN_CHECK_${line.id}_${settled}` : null,
    () =>
      plannedInvoicesService.savePlan(workspaceSlug, budget.id, line.id, {
        parts: JSON.parse(settled ?? "[]"),
        is_check: true,
      }),
    { keepPreviousData: true, shouldRetryOnError: false }
  );
  // While an amount is empty, what was worked out before says nothing
  const isFresh = asked !== undefined && settled === asked && !isLoading;
  const fits = Boolean(isFresh && worked?.adds_up);

  const change = (key: string, data: Partial<TDraftPart>) => {
    setParts((current) => current.map((part) => (part.key === key ? { ...part, ...data } : part)));
    setError(undefined);
  };

  const makeEqual = async (equal: number) => {
    setStart("equal");
    setCount(equal);
    try {
      const made = await plannedInvoicesService.savePlan(workspaceSlug, budget.id, line.id, { equal, is_check: true });
      setParts(toDraftParts(made, edit));
    } catch (problem) {
      showProblem(problem, t("planned_invoices.plan.failed"));
    }
  };

  const pickStart = (value: TStart) => {
    setIsChecked(false);
    setError(undefined);
    if (value === "equal") return void makeEqual(count);
    setStart(value);
    setParts(makeStart(value));
  };

  /** What's missing or too much goes on the last part that can still change. */
  const lastOpen = parts.map(({ locked }) => !locked).lastIndexOf(true);
  const lastWorked = worked?.parts[lastOpen];
  const fixed = lastWorked ? Number(lastWorked.amount) + Number(worked?.difference) : 0;
  const fixLast = () =>
    change(parts[lastOpen].key, { value: edit(String(Number(fixed.toFixed(2)))), isPercent: false });

  const getError = ({ text, value, when, on, milestoneId }: TDraftPart) => ({
    text: text.trim() ? undefined : t("planned_invoices.plan.text_required"),
    value: Number(read(value)) > 0 ? undefined : t("payments.record.amount_required"),
    day: when === "date" && !on ? t("planned_invoices.plan.pick_day") : undefined,
    milestone: when === "milestone" && !milestoneId ? t("planned_invoices.plan.pick_milestone") : undefined,
  });

  const handleSubmit = async () => {
    setIsChecked(true);
    const isWrong = parts.some((part) => !part.locked && Object.values(getError(part)).some(Boolean));
    if (isWrong || !payload) return;
    setError(undefined);
    setIsSaving(true);
    try {
      onSaved(await plannedInvoicesService.savePlan(workspaceSlug, budget.id, line.id, { parts: payload }));
      setToast({ type: "success", title: t("planned_invoices.plan.saved") });
      onClose();
    } catch (problem) {
      setError((problem as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  const handleRemove = async () => {
    setIsRemoving(true);
    try {
      onSaved(await plannedInvoicesService.removePlan(workspaceSlug, budget.id, line.id));
      onClose();
    } catch (problem) {
      showProblem(problem, t("planned_invoices.plan.failed"));
      setIsRemoving(false);
      setIsRemoveOpen(false);
    }
  };

  const renderSum = () => {
    if (!payload) return t("payments.record.amount_required");
    if (!worked || !isFresh || checkError) return checkError?.error;
    if (worked.adds_up) return t("planned_invoices.plan.adds_up", { amount: formatMoney(price, currency) });
    const difference = Number(worked.difference);
    return t(difference > 0 ? "planned_invoices.plan.missing" : "planned_invoices.plan.over", {
      amount: formatMoney(Math.abs(difference), currency),
    });
  };

  const renderWhen = (part: TDraftPart, errors: ReturnType<typeof getError>) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectField<TPlanPartWhen>
        size="lg"
        label={t("planned_invoices.plan.when")}
        options={WHENS.map((value) => ({ value, label: t(`planned_invoices.plan.${value}`) }))}
        value={part.when}
        onValueChange={(when) => when && change(part.key, { when })}
      />
      {part.when === "date" && (
        <DayField
          label={t("planned_invoices.plan.day")}
          value={part.on}
          error={isChecked ? errors.day : undefined}
          onChange={(on) => change(part.key, { on })}
        />
      )}
      {part.when === "milestone" && (
        <SelectField
          size="lg"
          label={t("planned_invoices.plan.milestone_label")}
          options={milestones?.milestones.map(({ id, name }) => ({ value: id, label: name })) ?? []}
          disabled={!milestones?.milestones.length}
          hint={milestones?.milestones.length ? undefined : t("planned_invoices.plan.no_milestones")}
          placeholder={t("planned_invoices.plan.pick_milestone")}
          error={isChecked ? errors.milestone : undefined}
          value={part.milestoneId}
          onValueChange={(milestoneId) => change(part.key, { milestoneId })}
        />
      )}
    </div>
  );

  const renderPart = (part: TDraftPart, index: number) => {
    const name = t("planned_invoices.plan.part", { number: index + 1 });
    const errors = getError(part);
    const amount = isFresh && !checkError ? worked?.parts[index]?.amount : undefined;
    if (part.locked)
      return (
        <li key={part.key} className="flex flex-col gap-0.5 rounded-lg border border-subtle bg-layer-2 p-4">
          <span className="flex justify-between gap-3 text-body-sm-medium text-primary">
            <span className="min-w-0 break-words">{part.text}</span>
            <span className="shrink-0 tabular-nums">{formatMoney(part.locked.amount, currency)}</span>
          </span>
          <span className="text-body-xs-regular text-tertiary">{t("planned_invoices.plan.locked")}</span>
        </li>
      );
    return (
      <li key={part.key}>
        <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-subtle p-4">
          <legend className="sr-only">{name}</legend>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <InputField
                size="lg"
                orientation="vertical"
                name={`text-${part.key}`}
                autoComplete="off"
                maxLength={200}
                label={t("planned_invoices.plan.text")}
                value={part.text}
                error={isChecked ? errors.text : undefined}
                onChange={(e) => change(part.key, { text: e.target.value })}
              />
            </div>
            {parts.length > 1 && (
              <IconButton
                variant="ghost"
                size="md"
                aria-label={t("planned_invoices.plan.remove", { number: index + 1 })}
                icon={<Icon icon={DeleteOutline} />}
                onClick={() => {
                  setParts(parts.filter(({ key }) => key !== part.key));
                  setStart(undefined);
                }}
              />
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <InputField
              size="lg"
              orientation="vertical"
              name={`value-${part.key}`}
              inputMode="decimal"
              autoComplete="off"
              maxLength={16}
              label={t(part.isPercent ? "planned_invoices.plan.percent" : "planned_invoices.plan.amount")}
              hint={
                part.isPercent && amount
                  ? t("planned_invoices.plan.comes_to", { amount: formatMoney(amount, currency) })
                  : undefined
              }
              value={part.value}
              error={isChecked ? errors.value : undefined}
              onChange={(e) => {
                change(part.key, { value: e.target.value });
                setStart(undefined);
              }}
            />
            <SelectField
              size="lg"
              label={t("planned_invoices.plan.as")}
              options={[
                { value: "percent", label: t("planned_invoices.plan.percent") },
                { value: "amount", label: `${t("planned_invoices.plan.amount")} (${currency})` },
              ]}
              value={part.isPercent ? "percent" : "amount"}
              onValueChange={(value) => {
                const isPercent = value === "percent";
                if (isPercent === part.isPercent) return;
                // The same part, said another way
                const share = Number(((Number(amount ?? 0) / Number(price)) * 100).toFixed(2));
                change(part.key, {
                  isPercent,
                  ...(amount && { value: edit(isPercent ? String(share) : amount) }),
                });
              }}
            />
          </div>
          {renderWhen(part, errors)}
        </fieldset>
      </li>
    );
  };

  return (
    <>
      <DialogForm
        title={t("planned_invoices.plan.title", { name: line.name })}
        description={t("planned_invoices.plan.description", { amount: formatMoney(price, currency) })}
        submitLabel={t("planned_invoices.plan.save")}
        isSaving={isSaving}
        isDisabled={!fits}
        error={error}
        notice={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="min-h-5 text-body-xs-medium text-primary tabular-nums">
              {renderSum()}
            </p>
            {isFresh && worked && !worked.adds_up && lastOpen >= 0 && fixed > 0 && (
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                label={t(
                  Number(worked.difference) > 0
                    ? "planned_invoices.plan.fix_last"
                    : "planned_invoices.plan.fix_last_over"
                )}
                onClick={fixLast}
              />
            )}
          </div>
        }
        onSubmit={() => void handleSubmit()}
        onCancel={onClose}
      >
        {!hasBilled && (
          <div className="flex flex-col gap-2">
            <span id="plan-start" className="text-body-sm-medium text-primary">
              {t("planned_invoices.plan.start_with")}
            </span>
            <div role="group" aria-labelledby="plan-start" className="flex flex-wrap items-center gap-2">
              {(["halves", "at_the_end", "equal"] as const).map((value) => (
                <Button
                  key={value}
                  variant={start === value ? "tertiary" : "secondary"}
                  size="md"
                  stretch="auto"
                  aria-pressed={start === value}
                  label={t(`planned_invoices.plan.${value}`)}
                  onClick={() => pickStart(value)}
                />
              ))}
              {start === "equal" && (
                <SelectField
                  size="md"
                  width="fit"
                  aria-label={t("planned_invoices.plan.equal_count")}
                  options={EQUAL_COUNTS.map((value) => ({ value: String(value), label: String(value) }))}
                  value={String(count)}
                  onValueChange={(value) => value && void makeEqual(Number(value))}
                />
              )}
            </div>
          </div>
        )}
        <ol className="flex flex-col gap-3">{parts.map(renderPart)}</ol>
        <div className="flex flex-wrap gap-2">
          {parts.length < MOST_PARTS && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              icon={<Icon icon={AddOutline} />}
              label={t("planned_invoices.plan.add")}
              onClick={() => {
                setParts([...parts, newPart()]);
                setStart(undefined);
              }}
            />
          )}
          {plan.parts.length > 0 && !hasBilled && (
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("planned_invoices.plan.delete")}
              onClick={() => setIsRemoveOpen(true)}
            />
          )}
        </div>
      </DialogForm>
      <ConfirmDialog
        isOpen={isRemoveOpen}
        title={t("planned_invoices.plan.delete_title")}
        content={t("planned_invoices.plan.delete_description")}
        primaryButtonText={{
          loading: t("client_portal.common.removing"),
          default: t("planned_invoices.plan.delete"),
        }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isRemoving}
        handleClose={() => setIsRemoveOpen(false)}
        handleSubmit={handleRemove}
      />
    </>
  );
});

function PlanContent(props: Omit<TFormProps, "onSaved">) {
  const { workspaceSlug, budget, line } = props;
  // hooks
  const { data: plan, error, mutate } = usePaymentPlan(workspaceSlug, budget.id, line);
  const reloadDeals = useReloadDeals();

  const handleSaved = (saved: TPaymentPlan): void => {
    void mutate(saved, { revalidate: false });
    // The plan is on the proposal of the deal
    void reloadDeals();
  };

  if (!plan)
    return (
      <div className="p-6">{error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}</div>
    );
  return <PlanForm {...props} plan={plan} onSaved={handleSaved} />;
}

type Props = Omit<TFormProps, "onSaved" | "line"> & { line: TFormProps["line"] | undefined };

/** Split a fixed price in parts, each with its own invoice. */
export function PlanDialog({ line, ...form }: Props) {
  return (
    <FormDialog isOpen={Boolean(line)} onClose={form.onClose} size="md">
      {line && <PlanContent {...form} line={line} />}
    </FormDialog>
  );
}
