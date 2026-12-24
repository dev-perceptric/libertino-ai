/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { SUPPORTED_LANGUAGES, useTranslation } from "@plane/i18n";
import type { TBillingSettings, TClientBilling, TClientBillingPayload, TClientCompany, TTaxRate } from "@plane/types";
// components
import { AddressFields, isSameAddress } from "@/components/billing-settings/address-fields";
import { readDays } from "@/components/billing-settings/days";
import { DaysField } from "@/components/billing-settings/days-field";
import { SettingsBox, SettingsForm } from "@/components/billing-settings/section";
import { useMoney } from "@/components/budgets/helper";
import { ClientInvoices } from "@/components/invoices/client-invoices";
import { ClientReminders } from "@/components/reminders/client-reminders";
// hooks
import { billingService, useBillingSettings, useClientBilling, useTaxRates } from "@/hooks/use-billing";
// local imports
import { PortalListLoader, PortalLoadError } from "../portal/load-states";

const OURS = "ours";

type TFormProps = {
  client: TClientCompany;
  billing: TClientBilling;
  settings: TBillingSettings;
  rates: TTaxRate[];
  onSave: (data: TClientBillingPayload) => Promise<void>;
};

function DetailsForm(props: TFormProps) {
  const { client, billing, settings, rates, onSave } = props;
  // states
  const [names, setNames] = useState({
    legal_name: billing.legal_name,
    tax_number: billing.tax_number,
    company_number: billing.company_number,
  });
  const [address, setAddress] = useState(billing.address);
  const [days, setDays] = useState(billing.payment_days === null ? "" : String(billing.payment_days));
  const [language, setLanguage] = useState(billing.language);
  const [rateId, setRateId] = useState(billing.tax_rate_id);
  const [perBudget, setPerBudget] = useState(billing.bills_per_budget);
  // hooks
  const { t } = useTranslation();
  // derived values
  const disabled = !billing.can_edit;
  const usualRate = rates.find(({ is_default }) => is_default);
  const ourLanguage = SUPPORTED_LANGUAGES.find(({ value }) => value === settings.language)?.label ?? settings.language;
  const data = {
    legal_name: names.legal_name.trim(),
    tax_number: names.tax_number.trim(),
    company_number: names.company_number.trim(),
    payment_days: readDays(days) ?? null,
    language,
    tax_rate_id: rateId,
    bills_per_budget: perBudget,
  };
  const areDaysWrong = data.payment_days === null && days.trim() !== "";
  const isChanged =
    areDaysWrong ||
    !isSameAddress(address, billing.address) ||
    (Object.keys(data) as (keyof typeof data)[]).some((field) => data[field] !== billing[field]);

  const renderName = (field: keyof typeof names, label: string, maxLength: number, hint?: string, error?: string) => (
    <InputField
      size="lg"
      orientation="vertical"
      name={field}
      autoComplete="off"
      maxLength={maxLength}
      label={label}
      hint={hint}
      error={error}
      disabled={disabled}
      value={names[field]}
      onChange={(e) => setNames({ ...names, [field]: e.target.value })}
    />
  );

  return (
    <SettingsForm
      title={t("billing_settings.client.title")}
      description={t(disabled ? "billing_settings.client.read_only" : "billing_settings.client.description")}
      isReadOnly={disabled}
      isChanged={isChanged}
      check={() => (areDaysWrong ? { field: "payment_days", message: t("billing_settings.days.wrong") } : undefined)}
      onSave={() => onSave({ ...data, address })}
    >
      {(error) => (
        <>
          {renderName(
            "legal_name",
            t("billing_settings.client.legal_name"),
            200,
            t("billing_settings.client.legal_name_hint", { name: client.name })
          )}
          <AddressFields
            value={address}
            onChange={setAddress}
            disabled={disabled}
            error={error && error.field !== "payment_days" ? error.message : undefined}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {renderName("tax_number", t("billing_settings.you.tax_number"), 40)}
            {renderName("company_number", t("billing_settings.you.company_number"), 40)}
            <DaysField
              value={days}
              onChange={setDays}
              disabled={disabled}
              emptyLabel={
                settings.payment_days === null
                  ? t("billing_settings.client.payment_days_unset")
                  : t("billing_settings.client.payment_days_ours", {
                      days: t("billing_settings.days.days", { count: settings.payment_days }),
                    })
              }
              error={error?.field === "payment_days" ? error.message : undefined}
            />
            <SelectField
              size="lg"
              label={t("billing_settings.client.tax_rate")}
              disabled={disabled}
              options={[
                {
                  value: OURS,
                  label: usualRate
                    ? t("billing_settings.client.tax_rate_usual", { name: usualRate.name })
                    : t("billing_settings.client.tax_rate_none"),
                },
                ...rates
                  .filter(({ id, is_archived }) => !is_archived || id === rateId)
                  .map(({ id, name }) => ({ value: id, label: name })),
              ]}
              value={rateId ?? OURS}
              onValueChange={(value) => setRateId(value === OURS ? null : value)}
            />
            <SelectField
              size="lg"
              label={t("billing_settings.client.language")}
              disabled={disabled}
              options={[
                { value: OURS, label: t("billing_settings.client.language_ours", { language: ourLanguage }) },
                ...SUPPORTED_LANGUAGES,
              ]}
              value={language || OURS}
              onValueChange={(value) => setLanguage(!value || value === OURS ? "" : value)}
            />
          </div>
          <SwitchField
            size="lg"
            switchSize="sm"
            label={t("billing_settings.client.per_budget")}
            description={t("billing_settings.client.per_budget_hint")}
            checked={perBudget}
            disabled={disabled}
            onCheckedChange={setPerBudget}
          />
        </>
      )}
    </SettingsForm>
  );
}

type Props = { workspaceSlug: string; client: TClientCompany; onGoToPeople: () => void };

/** What goes on a client's invoices, who gets them, and the invoices they had. */
export const ClientBilling = observer(function ClientBilling(props: Props) {
  const { workspaceSlug, client, onGoToPeople } = props;
  // hooks
  const { data: billing, error, mutate } = useClientBilling(workspaceSlug, client.id);
  const { data: settings, error: settingsError, mutate: mutateSettings } = useBillingSettings(workspaceSlug);
  const { data: rates, error: ratesError, mutate: mutateRates } = useTaxRates(workspaceSlug);
  const formatMoney = useMoney();
  const { t } = useTranslation();

  if (!billing || !settings || !rates) {
    const retry = () => void Promise.all([mutate(), mutateSettings(), mutateRates()]);
    return (error ?? settingsError ?? ratesError) ? <PortalLoadError onRetry={retry} /> : <PortalListLoader />;
  }

  const handleSave = async (data: TClientBillingPayload) => {
    await mutate(await billingService.updateClient(workspaceSlug, client.id, data), { revalidate: false });
  };

  return (
    <div className="flex flex-col gap-5">
      {billing.missing.length > 0 && (
        <Banner
          placement="inline"
          variant="warning"
          title={t("billing_settings.missing_title")}
          description={
            <ul className="list-disc ps-4">
              {billing.missing.map((key) => (
                <li key={key}>{t(`billing_settings.client.missing.${key}`)}</li>
              ))}
            </ul>
          }
        />
      )}
      {billing.credit && billing.credit.length > 0 && (
        <Banner
          placement="inline"
          variant="info"
          title={t("billing_settings.client.credit_title")}
          description={billing.credit
            .map(({ currency, amount }) =>
              t("billing_settings.client.credit", { amount: formatMoney(amount, currency) })
            )
            .join(" ")}
        />
      )}
      <ClientInvoices workspaceSlug={workspaceSlug} clientId={client.id} isArchived={Boolean(client.archived_at)} />
      <SettingsBox title={t("billing_settings.client.recipients")}>
        {billing.recipients.length ? (
          <ul className="flex flex-col gap-1">
            {billing.recipients.map(({ contact_id, name, email }) => (
              <li key={contact_id} className="text-body-xs-regular break-words text-secondary">
                <span className="text-primary">{name || email}</span>
                {name && ` · ${email}`}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-xs-regular text-tertiary">{t("billing_settings.client.nobody")}</p>
        )}
        <div>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("billing_settings.client.go_to_people")}
            onClick={onGoToPeople}
          />
        </div>
      </SettingsBox>
      <DetailsForm client={client} billing={billing} settings={settings} rates={rates} onSave={handleSave} />
      <ClientReminders workspaceSlug={workspaceSlug} clientId={client.id} />
    </div>
  );
});
