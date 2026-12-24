/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { SUPPORTED_LANGUAGES, useTranslation } from "@plane/i18n";
import type { TBillingSettings, TBillingSettingsPayload } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { AFTER_ONLINE } from "@/components/payments/account/from-setup";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { billingService, useBillingSettings, useTaxRates } from "@/hooks/use-billing";
import { useReloadHistory } from "@/hooks/use-record-activity";
// local imports
import { AddressFields, isSameAddress } from "./address-fields";
import { BankFields, cleanBank, isSameBank } from "./bank-fields";
import { readDays } from "./days";
import { DaysField } from "./days-field";
import { SampleDialog } from "./sample";
import { SettingsBox, SettingsForm } from "./section";
import { SetupWizard } from "./setup-wizard";
import { TaxRates } from "./tax-rates";
import { useNextNumber } from "./use-next-number";

const RECORD_TYPE = "billing_settings";

/** Changes when what's saved changes, such as after the questions. The form then starts again from the new details. */
const getFormKey = (settings: TBillingSettings, fields: (keyof TBillingSettings)[]): string =>
  JSON.stringify(fields.map((field) => settings[field]));

type TFormProps = {
  settings: TBillingSettings;
  onSave: (data: TBillingSettingsPayload) => Promise<void>;
};

function CompanyForm({ settings, onSave }: TFormProps) {
  // states
  const [legalName, setLegalName] = useState(settings.legal_name);
  const [taxNumber, setTaxNumber] = useState(settings.tax_number);
  const [companyNumber, setCompanyNumber] = useState(settings.company_number);
  const [address, setAddress] = useState(settings.address);
  // hooks
  const { t } = useTranslation();
  // derived values
  const names = {
    legal_name: legalName.trim(),
    tax_number: taxNumber.trim(),
    company_number: companyNumber.trim(),
  };
  const isChanged =
    names.legal_name !== settings.legal_name ||
    names.tax_number !== settings.tax_number ||
    names.company_number !== settings.company_number ||
    !isSameAddress(address, settings.address);

  return (
    <SettingsForm
      id="company"
      title={t("billing_settings.you.title")}
      isChanged={isChanged}
      onSave={() => onSave({ ...names, address })}
    >
      {(error) => (
        <>
          <InputField
            size="lg"
            orientation="vertical"
            name="legal_name"
            autoComplete="organization"
            maxLength={200}
            label={t("billing_settings.you.legal_name")}
            hint={t("billing_settings.you.legal_name_hint")}
            value={legalName}
            error={error?.field === "legal_name" ? error.message : undefined}
            onChange={(e) => setLegalName(e.target.value)}
          />
          <AddressFields
            isOwn
            value={address}
            onChange={setAddress}
            error={error && error.field !== "legal_name" ? error.message : undefined}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              size="lg"
              orientation="vertical"
              name="tax_number"
              autoComplete="off"
              maxLength={40}
              label={t("billing_settings.you.tax_number")}
              hint={t("billing_settings.you.tax_number_hint")}
              value={taxNumber}
              onChange={(e) => setTaxNumber(e.target.value)}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="company_number"
              autoComplete="off"
              maxLength={40}
              label={t("billing_settings.you.company_number")}
              hint={t("billing_settings.you.company_number_hint")}
              value={companyNumber}
              onChange={(e) => setCompanyNumber(e.target.value)}
            />
          </div>
        </>
      )}
    </SettingsForm>
  );
}

function BankForm({ settings, onSave }: TFormProps) {
  // states
  const [bank, setBank] = useState(settings.bank ?? {});
  // hooks
  const { t } = useTranslation();

  return (
    <SettingsForm
      id="bank"
      title={t("billing_settings.bank.title")}
      description={t("billing_settings.bank.description")}
      isChanged={!isSameBank(bank, settings.bank ?? {})}
      onSave={() => onSave({ bank: cleanBank(bank) })}
    >
      {(error) => <BankFields value={bank} onChange={setBank} error={error} />}
    </SettingsForm>
  );
}

function TextsForm({ settings, onSave }: TFormProps) {
  // states
  const [days, setDays] = useState(settings.payment_days === null ? "" : String(settings.payment_days));
  const [language, setLanguage] = useState(settings.language);
  const [note, setNote] = useState(settings.note);
  const [emailText, setEmailText] = useState(settings.email_text);
  const [namesPeople, setNamesPeople] = useState(settings.names_people);
  // hooks
  const { t } = useTranslation();
  // derived values
  const data = {
    payment_days: readDays(days) ?? null,
    language,
    note: note.trim(),
    email_text: emailText.trim(),
    names_people: namesPeople,
  };
  const isWrong = data.payment_days === null && (days.trim() !== "" || settings.payment_days !== null);
  const isChanged =
    isWrong || (Object.keys(data) as (keyof typeof data)[]).some((field) => data[field] !== settings[field]);

  return (
    <SettingsForm
      id="texts"
      title={t("billing_settings.texts.title")}
      isChanged={isChanged}
      check={() => (isWrong ? { field: "payment_days", message: t("billing_settings.days.wrong") } : undefined)}
      onSave={() => onSave(data)}
    >
      {(error) => (
        <>
          <DaysField
            value={days}
            onChange={setDays}
            hint={t("billing_settings.days.hint")}
            error={error?.field === "payment_days" ? error.message : undefined}
          />
          <SelectField
            size="lg"
            label={t("billing_settings.texts.language")}
            hint={t("billing_settings.texts.language_hint")}
            options={SUPPORTED_LANGUAGES}
            value={SUPPORTED_LANGUAGES.find(({ value }) => value === language)?.value}
            onValueChange={(value) => setLanguage(value ?? language)}
          />
          <TextAreaField
            size="lg"
            name="note"
            autoResize
            rows={2}
            maxRows={8}
            maxLength={2000}
            label={t("billing_settings.texts.note")}
            value={note}
            error={error?.field === "note" ? error.message : undefined}
            onChange={(e) => setNote(e.target.value)}
          />
          <TextAreaField
            size="lg"
            name="email_text"
            autoResize
            rows={2}
            maxRows={8}
            maxLength={2000}
            label={t("billing_settings.texts.email_text")}
            description={t("billing_settings.texts.email_text_hint")}
            value={emailText}
            error={error?.field === "email_text" ? error.message : undefined}
            onChange={(e) => setEmailText(e.target.value)}
          />
          <SwitchField
            size="lg"
            switchSize="sm"
            label={t("billing_settings.texts.names_people")}
            description={t("billing_settings.texts.names_people_hint")}
            checked={namesPeople}
            onCheckedChange={setNamesPeople}
          />
          {error && !["payment_days", "note", "email_text"].includes(error.field ?? "") && (
            <p role="alert" className="text-body-xs-regular text-danger-primary">
              {error.message}
            </p>
          )}
        </>
      )}
    </SettingsForm>
  );
}

function SettingsHistory(props: { workspaceSlug: string; settingsId: string }) {
  const { workspaceSlug, settingsId } = props;
  // hooks
  const { t } = useTranslation();
  // derived values
  const labels: Record<string, string> = {
    legal_name: t("billing_settings.you.legal_name"),
    tax_number: t("billing_settings.you.tax_number"),
    company_number: t("billing_settings.you.company_number"),
    address: t("billing_settings.address_title"),
    bank: t("billing_settings.bank.title"),
    bank_holder: t("billing_settings.bank.holder"),
    bank_name: t("billing_settings.bank.bank_name"),
    bank_bic: t("billing_settings.bank.bic"),
    bank_code: t("billing_settings.bank.bank_code"),
    bank_note: `${t("billing_settings.bank.title")}, ${t("billing_settings.bank.note")}`,
    answered_tax: t("billing_settings.tax.title"),
    payment_days: t("billing_settings.days.title"),
    language: t("billing_settings.texts.language"),
    names_people: t("billing_settings.texts.names_people"),
    note: t("billing_settings.texts.note"),
    email_text: t("billing_settings.texts.email_text"),
  };

  return (
    <div className="rounded-lg border border-subtle p-4">
      <Collapsible trigger={t("billing_settings.history")}>
        <RecordActivityList
          workspaceSlug={workspaceSlug}
          recordType={RECORD_TYPE}
          recordId={settingsId}
          fieldLabel={(field) => labels[field] ?? field}
          formatValue={(field, value) =>
            // It's only on when they said so themselves. With a tax rate nobody has to
            field === "answered_tax"
              ? t(value ? "billing_settings.wizard.tax_none" : "billing_settings.not_filled_in")
              : undefined
          }
        />
      </Collapsible>
    </div>
  );
}

/** Our own details for invoices, the bank account, tax rates and what's on every invoice. For admins. */
export const BillingPage = observer(function BillingPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isSampleOpen, setIsSampleOpen] = useState(false);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  // router
  const router = useRouter();
  // Back from Stripe, in the middle of the questions
  const isHalfway = useSearchParams().has("setup");
  // store hooks
  const { currentWorkspace } = useWorkspace();
  // hooks
  const { data: settings, error, mutate } = useBillingSettings(workspaceSlug);
  const { data: rates } = useTaxRates(workspaceSlug);
  const { example } = useNextNumber(workspaceSlug, true);
  const reloadHistory = useReloadHistory(workspaceSlug, RECORD_TYPE, settings?.id ?? "");
  const { t } = useTranslation();

  const handleSave = async (data: TBillingSettingsPayload) => {
    await mutate(await billingService.updateSettings(workspaceSlug, data), { revalidate: false });
    void reloadHistory();
  };

  const renderContent = () => {
    if (!settings) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <>
        {settings.missing.length > 0 && (
          <Banner
            placement="inline"
            variant="warning"
            title={t("billing_settings.missing_title")}
            description={
              <ul className="list-disc ps-4">
                {settings.missing.map((key) => (
                  <li key={key}>{t(`billing_settings.missing.${key}`)}</li>
                ))}
              </ul>
            }
            actions={
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                label={t("billing_settings.go_through")}
                onClick={() => setIsWizardOpen(true)}
              />
            }
          />
        )}
        <CompanyForm
          key={getFormKey(settings, ["legal_name", "tax_number", "company_number", "address"])}
          settings={settings}
          onSave={handleSave}
        />
        <BankForm key={getFormKey(settings, ["bank"])} settings={settings} onSave={handleSave} />
        <SettingsBox
          id="tax"
          title={t("billing_settings.tax.title")}
          description={t("billing_settings.tax.description")}
        >
          <TaxRates workspaceSlug={workspaceSlug} canEdit />
        </SettingsBox>
        <TextsForm
          key={getFormKey(settings, ["payment_days", "language", "note", "email_text", "names_people"])}
          settings={settings}
          onSave={handleSave}
        />
        <div className="grid gap-6 sm:grid-cols-2">
          <SettingsBox
            title={t("billing_settings.numbers.title")}
            description={
              example
                ? t("billing_settings.numbers.example", { number: example })
                : t("billing_settings.numbers.description")
            }
          >
            <div className="mt-auto">
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                nativeButton={false}
                label={t("billing_settings.numbers.change")}
                render={<Link href={`/${workspaceSlug}/settings/numbers/`} />}
              />
            </div>
          </SettingsBox>
          <SettingsBox title={t("billing_settings.look.title")} description={t("billing_settings.look.description")}>
            <div className="mt-auto">
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                nativeButton={false}
                label={t("billing_settings.look.change")}
                render={<Link href={`/${workspaceSlug}/settings/documents/`} />}
              />
            </div>
          </SettingsBox>
        </div>
        {settings.id && <SettingsHistory workspaceSlug={workspaceSlug} settingsId={settings.id} />}
        <SampleDialog
          isOpen={isSampleOpen}
          onClose={() => setIsSampleOpen(false)}
          settings={settings}
          rate={rates?.find(({ is_default }) => is_default)}
          currency={currentWorkspace?.currency ?? "USD"}
          number={example}
        />
      </>
    );
  };

  return (
    <WorkspaceSettingsPageFrame
      settingsKey="billing"
      description={t("billing_settings.description")}
      control={
        settings && (
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("billing_settings.sample.show")}
            onClick={() => setIsSampleOpen(true)}
          />
        )
      }
    >
      {renderContent()}
      <SetupWizard
        workspaceSlug={workspaceSlug}
        isOpen={isWizardOpen || isHalfway}
        startAt={isHalfway ? AFTER_ONLINE : undefined}
        onClose={() => {
          setIsWizardOpen(false);
          if (isHalfway) router.replace(`/${workspaceSlug}/settings/billing/`);
        }}
      />
    </WorkspaceSettingsPageFrame>
  );
});
