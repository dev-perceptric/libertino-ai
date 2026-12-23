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
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// components
import { RepricingDialog, useRepricing } from "@/components/budgets/repricing-dialog";
import { ProjectSelect } from "@/components/dropdowns/project/project-select";
import { CurrencySelect } from "@/components/global/currency-select";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, showErrorToast } from "./helper";

const clientsService = new ClientsService();

type Props = {
  workspaceSlug: string;
  client: TClientCompany;
  onClose: () => void;
  onSaved: (client: TClientCompany) => void;
};

const ClientForm = observer(function ClientForm(props: Props) {
  const { workspaceSlug, client, onClose, onSaved } = props;
  // states
  const [name, setName] = useState(client.name);
  const [projectIds, setProjectIds] = useState<string[]>(client.project_ids);
  const [requestProjectId, setRequestProjectId] = useState<string | null>(client.request_project_id);
  const [sharesNewWork, setSharesNewWork] = useState(client.shares_new_work);
  const [hourlyRate, setHourlyRate] = useState(String(client.hourly_rate ?? ""));
  const [currency, setCurrency] = useState(client.currency);
  const [monthlyHours, setMonthlyHours] = useState(String(client.monthly_hours ?? ""));
  const [rateError, setRateError] = useState<string | undefined>();
  const [hoursError, setHoursError] = useState<string | undefined>();
  const [nameError, setNameError] = useState<string | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // store hooks
  const { getProjectById } = useProject();
  const { seesAll } = useMoneyAccess(workspaceSlug);
  // plane hooks
  const { t } = useTranslation();
  const { send, question } = useRepricing();
  // New requests land in the first project until someone picks another one
  const requestProject =
    requestProjectId && projectIds.includes(requestProjectId) ? requestProjectId : (projectIds[0] ?? null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameError(t("client_portal.clients.name_required"));
      return;
    }
    // People type "85.50" and "85,50"
    const rate = hourlyRate.trim() ? Number(hourlyRate.trim().replace(",", ".")) : null;
    const hours = monthlyHours.trim() ? Number(monthlyHours.trim()) : null;
    const isRateValid = rate === null || (rate >= 0 && rate < 10_000_000);
    const isHoursValid = hours === null || (Number.isInteger(hours) && hours >= 1 && hours <= 10_000);
    setRateError(isRateValid ? undefined : t("time.client.invalid_rate"));
    setHoursError(isHoursValid ? undefined : t("time.client.invalid_hours"));
    if (!isRateValid || !isHoursValid) return;
    setIsSubmitting(true);
    try {
      const answer = await send((is_confirmed) =>
        clientsService.updateClient(workspaceSlug, client.id, {
          name: name.trim(),
          project_ids: projectIds,
          request_project_id: requestProject,
          shares_new_work: sharesNewWork,
          // Left alone when this person can't see it
          ...(seesAll && { hourly_rate: rate && Math.round(rate * 100) / 100 }),
          // Without a choice of its own, a client follows the workspace
          ...(currency !== client.currency && { currency }),
          monthly_hours: hours,
          is_confirmed,
        })
      );
      if (answer) onSaved(answer.data);
      else setIsSubmitting(false);
    } catch (error) {
      if ((error as { field?: string } | undefined)?.field === "name")
        setNameError(getErrorMessage(error, t("client_portal.common.try_again")));
      else showErrorToast(t("client_portal.clients.not_saved"), error, t("client_portal.common.try_again"));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("client_portal.clients.edit")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              label={t("client_portal.clients.name")}
              placeholder={t("client_portal.clients.name_placeholder")}
              required
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(undefined);
              }}
              error={nameError}
            />
            <div className="flex flex-col gap-1.5">
              <span className="text-body-sm-medium text-primary">{t("client_portal.clients.projects")}</span>
              <span className="text-caption-md-regular text-tertiary">
                {t("client_portal.clients.projects_description")}
              </span>
              <ProjectSelect
                multiple
                variant="select-md"
                className="w-full max-w-none"
                value={projectIds}
                onChange={setProjectIds}
                placeholder={t("client_portal.clients.pick_projects")}
              />
            </div>
            {projectIds.length > 1 && (
              <SelectField
                size="lg"
                label={t("client_portal.clients.request_project")}
                description={t("client_portal.clients.request_project_description", { intake: t("sidebar.intake") })}
                options={projectIds.map((id) => ({ value: id, label: getProjectById(id)?.name ?? "" }))}
                value={requestProject}
                onValueChange={setRequestProjectId}
              />
            )}
            <SwitchField
              size="lg"
              switchSize="sm"
              name="shares_new_work"
              label={t("client_portal.clients.auto_share")}
              description={t("client_portal.clients.auto_share_description")}
              checked={sharesNewWork}
              onCheckedChange={setSharesNewWork}
            />
            {seesAll && (
              <CurrencySelect
                label={t("budgets.client_currency")}
                hint={t("budgets.client_currency_description")}
                value={currency}
                onChange={setCurrency}
              />
            )}
            {seesAll && (
              <InputField
                size="lg"
                orientation="vertical"
                name="hourly_rate"
                inputMode="decimal"
                autoComplete="off"
                label={t("time.client.hourly_rate", { currency })}
                description={t("budgets.client_rate_description")}
                placeholder="90"
                value={hourlyRate}
                onChange={(e) => {
                  setHourlyRate(e.target.value);
                  setRateError(undefined);
                }}
                error={rateError}
              />
            )}
            <InputField
              size="lg"
              orientation="vertical"
              name="monthly_hours"
              inputMode="numeric"
              autoComplete="off"
              label={t("time.client.monthly_hours")}
              description={t("time.client.monthly_hours_description")}
              placeholder="20"
              value={monthlyHours}
              onChange={(e) => {
                setMonthlyHours(e.target.value);
                setHoursError(undefined);
              }}
              error={hoursError}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={isSubmitting}
        />
      </DialogActions>
      <RepricingDialog question={question} of="rate" />
    </form>
  );
});

export function ClientModal(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="md">
        <ClientForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
