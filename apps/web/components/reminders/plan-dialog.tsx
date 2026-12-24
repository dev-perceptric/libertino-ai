/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { v4 as uuidv4 } from "uuid";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { AddOutline, DeleteOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TReminderPlan, TReminderPlanPayload } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// hooks
import { remindersService } from "@/hooks/use-reminders";
// local imports
import { LONGEST_SUBJECT, LONGEST_TEXT, REMINDER_WORDS } from "./helper";
import { ReminderPreview } from "./reminder-preview";

const MOST_STEPS = 8;
const MOST_BEFORE = 30;
const MOST_AFTER = 120;
const WEEK = 7;
// One or more digits and nothing else. Matches "7"; rejects "-7", "1.5" and "".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%24&flags=gm&testString=7%0A-7%0A1.5
const WHOLE_NUMBER = /^\d+$/;

type TSide = "before" | "after";

type TDraftStep = { key: string; days: string; side: TSide; subject: string; text: string };

const toDraft = ({ days, subject, text }: TReminderPlan["steps"][number]): TDraftStep => ({
  key: uuidv4(),
  days: String(Math.abs(days)),
  side: days < 0 ? "before" : "after",
  subject,
  text,
});

/** Days from the due date, or nothing when it isn't a number we can use. */
const readStepDays = ({ days, side }: TDraftStep): number | undefined => {
  const typed = days.trim();
  if (!WHOLE_NUMBER.test(typed) || Number(typed) > (side === "before" ? MOST_BEFORE : MOST_AFTER)) return undefined;
  // Without the check, zero days before would be a negative zero
  return Number(typed) && side === "before" ? -Number(typed) : Number(typed);
};

type TFormProps = {
  workspaceSlug: string;
  /** The one to change */
  plan?: TReminderPlan;
  /** What a new plan starts with */
  usual: TReminderPlan | undefined;
  onSaved: (plans: { plans: TReminderPlan[] }) => void;
  onClose: () => void;
};

function PlanForm({ workspaceSlug, plan, usual, onSaved, onClose }: TFormProps) {
  // states
  const [name, setName] = useState(plan?.name ?? "");
  const [isDefault, setIsDefault] = useState(plan?.is_default ?? false);
  const [asksFirst, setAsksFirst] = useState(plan?.asks_first ?? false);
  const [steps, setSteps] = useState(() => (plan ?? usual)?.steps.map(toDraft) ?? []);
  const [isChecked, setIsChecked] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const change = (key: string, data: Partial<TDraftStep>) => {
    setSteps((current) => current.map((step) => (step.key === key ? { ...step, ...data } : step)));
    setError(undefined);
  };

  const addStep = () => {
    const last = steps.at(-1);
    const days = last ? (readStepDays(last) ?? 0) : 0;
    setSteps([...steps, { ...toDraft({ days: Math.max(0, days) + WEEK, subject: "", text: "" }) }]);
  };

  const handleSubmit = async () => {
    setIsChecked(true);
    setError(undefined);
    const ready = steps.flatMap((step) => {
      const days = readStepDays(step);
      const [subject, text] = [step.subject.trim(), step.text.trim()];
      return days === undefined || !subject || !text ? [] : [{ days, subject, text }];
    });
    if (!name.trim() || ready.length < steps.length) return;
    setIsSaving(true);
    const data: TReminderPlanPayload = {
      name: name.trim(),
      asks_first: asksFirst,
      steps: ready,
      ...(isDefault && { is_default: true }),
    };
    try {
      onSaved(
        await (plan
          ? remindersService.updatePlan(workspaceSlug, plan.id, data)
          : remindersService.createPlan(workspaceSlug, data))
      );
      setToast({ type: "success", title: t("invoice_reminders.plan.saved") });
      onClose();
    } catch (problem) {
      const { error: message } = (problem ?? {}) as { error?: string };
      setError(message ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  const renderStep = (step: TDraftStep, index: number) => {
    const days = readStepDays(step);
    const isEmpty = !step.subject.trim() || !step.text.trim();
    const title = t("invoice_reminders.plan.step", { number: index + 1 });
    return (
      <fieldset key={step.key} className="flex min-w-0 flex-col gap-3 rounded-lg border border-subtle p-4">
        <legend className="sr-only">{title}</legend>
        <div className="flex items-center justify-between gap-2">
          <span aria-hidden="true" className="text-body-sm-semibold text-primary">
            {title}
          </span>
          {steps.length > 1 && (
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={t("invoice_reminders.plan.remove_step", { number: index + 1 })}
              icon={<Icon icon={DeleteOutline} />}
              onClick={() => setSteps(steps.filter(({ key }) => key !== step.key))}
            />
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
          <InputField
            size="lg"
            orientation="vertical"
            name={`days-${step.key}`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            label={t("invoice_reminders.plan.days")}
            value={step.days}
            aria-invalid={isChecked && days === undefined ? true : undefined}
            onChange={(e) => change(step.key, { days: e.target.value })}
          />
          <SelectField
            size="lg"
            label={t("invoice_reminders.plan.side")}
            options={(["before", "after"] as const).map((value) => ({
              value,
              label: t(`invoice_reminders.plan.${value}`),
            }))}
            value={step.side}
            onValueChange={(value) => change(step.key, { side: value === "before" ? "before" : "after" })}
          />
        </div>
        {isChecked && days === undefined && (
          <p role="alert" className="text-caption-md-regular text-danger-primary">
            {t("invoice_reminders.plan.days_wrong")}
          </p>
        )}
        <InputField
          size="lg"
          orientation="vertical"
          name={`subject-${step.key}`}
          autoComplete="off"
          maxLength={LONGEST_SUBJECT}
          label={t("invoice_reminders.plan.subject")}
          value={step.subject}
          onChange={(e) => change(step.key, { subject: e.target.value })}
        />
        <TextAreaField
          size="lg"
          name={`text-${step.key}`}
          autoResize
          rows={3}
          maxRows={10}
          maxLength={LONGEST_TEXT}
          label={t("invoice_reminders.plan.text")}
          description={t("invoice_reminders.plan.words", { words: REMINDER_WORDS })}
          value={step.text}
          error={isChecked && isEmpty ? t("invoice_reminders.plan.text_required") : undefined}
          onChange={(e) => change(step.key, { text: e.target.value })}
        />
        {!isEmpty && (
          <Collapsible trigger={t("invoice_reminders.plan.preview")}>
            <ReminderPreview days={days ?? 0} subject={step.subject} text={step.text} />
          </Collapsible>
        )}
      </fieldset>
    );
  };

  return (
    <DialogForm
      title={
        plan ? t("invoice_reminders.plan.title_change", { name: plan.name }) : t("invoice_reminders.plan.title_new")
      }
      description={t("invoice_reminders.changes_count")}
      submitLabel={t("client_portal.common.save")}
      isSaving={isSaving}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="name"
        autoComplete="off"
        maxLength={120}
        label={t("invoice_reminders.plan.name")}
        value={name}
        error={isChecked && !name.trim() ? t("invoice_reminders.plan.name_required") : undefined}
        onChange={(e) => setName(e.target.value)}
      />
      {/* Another plan takes over by being switched on itself */}
      {!plan?.is_default && (
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("invoice_reminders.plan.make_usual")}
          description={t("invoice_reminders.plan.make_usual_hint")}
          checked={isDefault}
          onCheckedChange={setIsDefault}
        />
      )}
      <SwitchField
        size="lg"
        switchSize="sm"
        label={t("invoice_reminders.plan.asks_first")}
        description={t("invoice_reminders.plan.asks_first_hint")}
        checked={asksFirst}
        onCheckedChange={setAsksFirst}
      />
      {steps.map(renderStep)}
      {steps.length < MOST_STEPS && (
        <div>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={t("invoice_reminders.plan.add_step")}
            onClick={addStep}
          />
        </div>
      )}
    </DialogForm>
  );
}

/** Make a plan or change one: on which days a reminder goes out, and what it says. */
export function PlanDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose} size="lg">
      <PlanForm {...form} />
    </FormDialog>
  );
}
