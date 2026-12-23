/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetPayload, TEvery } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// services
import type { TBudgetReader } from "@/services/budget.service";
import { BudgetService } from "@/services/budget.service";
// local imports
import { usePeriodName } from "./helper";
import type { TPeriodDates } from "./period-name";
import { getPeriodsFrom } from "./period-name";

const budgetService = new BudgetService();

// How far ahead someone can pick
const CHOICES = 12;
const FOREVER = "forever";

type TProps = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  reader: TBudgetReader;
  onSaved: (budget: TBudgetDetail) => void;
  onClose: () => void;
};
type TFormProps = TProps & { every: TEvery };

/** The month with today in it and the ones after, or the first months of a retainer that didn't begin yet. */
const getChoices = ({ starts_on }: TBudgetDetail, every: TEvery, today: string): TPeriodDates[] => {
  const start = starts_on ?? today;
  const [first, ...rest] = getPeriodsFrom(start > today ? start : today, every, CHOICES);
  // The first month can begin halfway
  return [{ ...first, starts_on: start > first.starts_on ? start : first.starts_on }, ...rest];
};

/** Saves the dates. The server knows about months with time on them, and what it says belongs to one field. */
const useSaveDates = ({ workspaceSlug, budget, reader, onSaved, onClose }: TProps) => {
  const [error, setError] = useState<{ field: string; message: string } | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  const { t } = useTranslation();

  const save = async (data: Partial<TBudgetPayload>) => {
    setIsSaving(true);
    try {
      onSaved(await budgetService.updateBudget(workspaceSlug, budget.id, data, reader));
      onClose();
    } catch (reason) {
      const { field, error: message } = (reason ?? {}) as { field?: string; error?: string };
      if (field && message) setError({ field, message });
      else showTimeError(t("budgets.failed"), reason, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };
  const getError = (field: string) => (error?.field === field ? error.message : undefined);
  return { save, isSaving, getError, clearError: () => setError(undefined) };
};

function MonthForm(props: {
  title: string;
  description: string;
  confirm: string;
  isSaving: boolean;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const { title, description, confirm, isSaving, onSubmit, onClose, children } = props;
  const { t } = useTranslation();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void onSubmit();
  };

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5">{children}</div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={confirm} loading={isSaving} />
      </DialogActions>
    </form>
  );
}

function PauseForm(props: TFormProps) {
  const { budget, every, reader, onClose } = props;
  // hooks
  const { t } = useTranslation();
  const getPeriodName = usePeriodName();
  const { save, isSaving, getError, clearError } = useSaveDates(props);
  // derived values
  const choices = getChoices(budget, every, reader.today);
  // states
  const [from, setFrom] = useState(() => {
    // Someone can change a pause they planned. Else the next month, because this one usually has time already
    const planned = choices.find(({ starts_on }) => starts_on === budget.paused_from);
    return (planned ?? choices.find(({ starts_on }) => starts_on > reader.today) ?? choices[0]).starts_on;
  });
  const ends = getPeriodsFrom(from, every, CHOICES);
  const [until, setUntil] = useState(budget.paused_until ?? FOREVER);
  // A pause can't end before it starts
  const shownUntil = until === FOREVER || ends.some(({ ends_on }) => ends_on === until) ? until : FOREVER;

  return (
    <MonthForm
      title={t("retainers.pause.title")}
      description={t("retainers.pause.description", { every })}
      confirm={t("retainers.pause.action")}
      isSaving={isSaving}
      onSubmit={() => save({ paused_from: from, paused_until: shownUntil === FOREVER ? null : shownUntil })}
      onClose={onClose}
    >
      <SelectField
        size="lg"
        label={t("retainers.pause.from")}
        options={choices.map((period) => ({ value: period.starts_on, label: getPeriodName(period, every) }))}
        value={from}
        error={getError("paused_from")}
        onValueChange={(value) => {
          if (value) setFrom(value);
          clearError();
        }}
      />
      <SelectField
        size="lg"
        label={t("retainers.pause.until")}
        options={[
          { value: FOREVER, label: t("retainers.pause.until_resumed") },
          ...ends.map((period) => ({
            value: period.ends_on,
            label: t("retainers.pause.until_end", { period: getPeriodName(period, every) }),
          })),
        ]}
        value={shownUntil}
        error={getError("paused_until")}
        onValueChange={(value) => {
          if (value) setUntil(value);
          clearError();
        }}
      />
    </MonthForm>
  );
}

function StopForm(props: TFormProps) {
  const { budget, every, reader, onClose } = props;
  // hooks
  const { t } = useTranslation();
  const getPeriodName = usePeriodName();
  const { save, isSaving, getError, clearError } = useSaveDates(props);
  // derived values
  const choices = getChoices(budget, every, reader.today);
  // states
  const [last, setLast] = useState(
    () => (choices.find(({ ends_on }) => ends_on === budget.ends_on) ?? choices[0]).ends_on
  );

  return (
    <MonthForm
      title={t("retainers.stop.title")}
      description={t("retainers.stop.description")}
      confirm={t("retainers.stop.confirm")}
      isSaving={isSaving}
      onSubmit={() => save({ ends_on: last })}
      onClose={onClose}
    >
      <SelectField
        size="lg"
        label={t("retainers.stop.question", { every })}
        options={choices.map((period) => ({ value: period.ends_on, label: getPeriodName(period, every) }))}
        value={last}
        error={getError("ends_on")}
        onValueChange={(value) => {
          if (value) setLast(value);
          clearError();
        }}
      />
    </MonthForm>
  );
}

const FORMS = { pause: PauseForm, stop: StopForm };

/** Pause a retainer for a while, or say which month is the last one. */
export function MonthDialog(props: TProps & { open: keyof typeof FORMS | undefined }) {
  const { open, ...formProps } = props;
  // The words stay while the dialog closes
  const [last, setLast] = useState<keyof typeof FORMS>("pause");
  if (open && open !== last) setLast(open);
  const Form = FORMS[open ?? last];
  const { every } = formProps.budget;
  if (!every) return null;

  return (
    <Dialog
      open={Boolean(open)}
      onOpenChange={(isOpen) => {
        if (!isOpen) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <Form {...formProps} every={every} />
      </DialogContent>
    </Dialog>
  );
}
