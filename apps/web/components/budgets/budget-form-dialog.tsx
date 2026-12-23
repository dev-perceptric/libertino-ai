/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { EUserPermissions } from "@plane/constants";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetPayload } from "@plane/types";
// components
import { CurrencySelect } from "@/components/global/currency-select";
import { parseDay, showTimeError, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
import { useUserProfile } from "@/hooks/store/user";
import { useClients } from "@/hooks/use-clients";
// services
import type { TBudgetReader } from "@/services/budget.service";
import { BudgetService } from "@/services/budget.service";

const budgetService = new BudgetService();

const NONE = "none";

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  reader: TBudgetReader;
  onSaved: (budget: TBudgetDetail) => void;
  onClose: () => void;
};

type TValues = Required<Omit<TBudgetPayload, "state">>;

const BudgetForm = observer(function BudgetForm(props: Props) {
  const { workspaceSlug, budget, reader, onSaved, onClose } = props;
  // The budget as it was when this opened, so only what changed here is saved
  const [initial] = useState<TValues>({
    name: budget.name,
    client_id: budget.client_id,
    project_id: budget.project_id,
    currency: budget.currency,
    starts_on: budget.starts_on,
    ends_on: budget.ends_on,
    owner_id: budget.owner_id,
    po_number: budget.po_number ?? "",
    note: budget.note ?? "",
  });
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof TValues, string>>>({});
  const [isSaving, setIsSaving] = useState(false);
  // store hooks
  const { getProjectById } = useProject();
  const { workspace, getUserDetails } = useMember();
  const { data: userProfile } = useUserProfile();
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const client = clients?.find(({ id }) => id === values.client_id);
  const choices = clients?.filter(({ id, archived_at }) => !archived_at || id === budget.client_id) ?? [
    { id: budget.client_id, name: budget.client_name },
  ];
  const projectIds = [...new Set([...(client?.project_ids ?? []), ...(values.project_id ? [values.project_id] : [])])];
  const team = (workspace.workspaceMemberIds ?? []).flatMap((id) => {
    const member = workspace.getWorkspaceMemberDetails(id);
    const isTeam = member && Number(member.role) >= EUserPermissions.MEMBER && member.is_active !== false;
    const user = getUserDetails(id);
    return isTeam && user
      ? [{ value: id, label: `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim() || user.display_name }]
      : [];
  });

  const change = (data: Partial<TValues>) => {
    setValues((current) => ({ ...current, ...data }));
    setErrors({});
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!values.name.trim()) {
      setErrors({ name: t("budgets.edit.name_required") });
      return;
    }
    const changed = Object.fromEntries(
      Object.entries(values).filter(([field, value]) => value !== initial[field as keyof TValues])
    ) as Partial<TBudgetPayload>;
    setIsSaving(true);
    try {
      if (Object.keys(changed).length > 0)
        onSaved(await budgetService.updateBudget(workspaceSlug, budget.id, changed, reader));
      onClose();
    } catch (error) {
      const { field, error: message } = (error ?? {}) as { field?: keyof TValues; error?: string };
      if (field && message) setErrors({ [field]: message });
      else showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  const renderDay = (field: "starts_on" | "ends_on") => {
    const day = values[field];
    return (
      <fieldset className="flex min-w-0 flex-col">
        <legend className="mb-1.5 text-body-sm-medium text-primary">{t(`budgets.edit.${field}`)}</legend>
        <DateSelect
          variant="select-md"
          className="w-full max-w-none"
          value={day ? parseDay(day) : null}
          onChange={(date) => change({ [field]: date ? toPayloadDate(date) : null })}
          minDate={field === "ends_on" && values.starts_on ? parseDay(values.starts_on) : undefined}
          weekStartsOn={userProfile?.start_of_the_week}
          placeholder={t("budgets.edit.no_day")}
          icon={<CalendarOutline />}
          clearable
        />
        {errors[field] && (
          <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
            {errors[field]}
          </p>
        )}
      </fieldset>
    );
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("budgets.edit.action")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              label={t("budgets.edit.name")}
              maxLength={120}
              value={values.name}
              error={errors.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            <SelectField
              size="lg"
              label={t("budgets.edit.client")}
              options={choices.map(({ id, name }) => ({ value: id, label: name }))}
              value={values.client_id}
              error={errors.client_id}
              onValueChange={(id) => id && change({ client_id: id, project_id: null })}
            />
            <SelectField
              size="lg"
              label={t("budgets.edit.project")}
              options={[
                { value: NONE, label: t("budgets.list.no_project") },
                ...projectIds.map((id) => ({
                  value: id,
                  label: getProjectById(id)?.name ?? (id === budget.project_id ? (budget.project_name ?? "") : ""),
                })),
              ]}
              value={values.project_id ?? NONE}
              error={errors.project_id}
              onValueChange={(id) => change({ project_id: !id || id === NONE ? null : id })}
            />
            <div className="grid grid-cols-2 gap-3">
              {renderDay("starts_on")}
              {renderDay("ends_on")}
            </div>
            {budget.can_set_owner && (
              <SelectField
                size="lg"
                label={t("budgets.edit.owner")}
                options={[{ value: NONE, label: t("budgets.edit.no_owner") }, ...team]}
                value={values.owner_id ?? NONE}
                error={errors.owner_id}
                onValueChange={(id) => change({ owner_id: !id || id === NONE ? null : id })}
              />
            )}
            {budget.lines.length === 0 && (
              <CurrencySelect
                label={t("budgets.list.currency")}
                value={values.currency}
                onChange={(currency) => change({ currency })}
              />
            )}
            <InputField
              size="lg"
              orientation="vertical"
              name="po_number"
              autoComplete="off"
              label={t("budgets.edit.po_number")}
              maxLength={60}
              value={values.po_number}
              onChange={(e) => change({ po_number: e.target.value })}
            />
            <TextAreaField
              size="lg"
              autoResize
              maxRows={6}
              label={t("budgets.edit.note")}
              maxLength={2000}
              value={values.note}
              onChange={(e) => change({ note: e.target.value })}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={t("budgets.save")} loading={isSaving} />
      </DialogActions>
    </form>
  );
});

export function BudgetFormDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <BudgetForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
