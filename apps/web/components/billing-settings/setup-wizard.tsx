/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TBillingSettings, TClientCompany, TNumberSeries, TTaxRate } from "@plane/types";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { getErrorMessage, looksLikeEmail } from "@/components/client-portal/team/helper";
import { getNumberExample, PREFIX, WHOLE_NUMBER } from "@/components/number-series/helper";
import { AFTER_ONLINE, rememberSetup } from "@/components/payments/account/from-setup";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { billingService, useBillingSettings, useTaxRates } from "@/hooks/use-billing";
import { useClients } from "@/hooks/use-clients";
import { paymentsService, usePaymentAccount } from "@/hooks/use-payments";
// services
import { ClientsService } from "@/services/client-portal";
import { NumberSeriesService } from "@/services/number-series.service";
// local imports
import { AddressFields } from "./address-fields";
import { BankFields, cleanBank } from "./bank-fields";
import { readDays, USUAL_DAYS } from "./days";
import type { TPersonPick } from "./people-fields";
import { NO_PICK, NOBODY, PeopleFields, SOMEONE_NEW } from "./people-fields";
import { readPercent } from "./percent";
import { InvoiceSample } from "./sample";
import type { TSettingsError } from "./section";
import { useNextNumber } from "./use-next-number";

const clientsService = new ClientsService();
const numberSeriesService = new NumberSeriesService();

const OTHER_DAYS = "other";
const DEFAULT_DAYS = "30";

type TProps = {
  workspaceSlug: string;
  isOpen: boolean;
  onClose: () => void;
  /** The question to go on with, for someone who was at Stripe in between */
  startAt?: string;
};

type TStepsProps = TProps & {
  settings: TBillingSettings;
  rate: TTaxRate | undefined;
  series: TNumberSeries;
  year: number;
  clients: TClientCompany[];
  /** This server has Stripe keys, and nobody connected an account yet */
  canConnect: boolean;
  onRestart: () => void;
};

const SetupSteps = observer(function SetupSteps(props: TStepsProps) {
  const { workspaceSlug, isOpen, onClose, onRestart, startAt, settings, rate, series, year, clients, canConnect } =
    props;
  // states
  const [legalName, setLegalName] = useState(settings.legal_name);
  const [companyNumber, setCompanyNumber] = useState(settings.company_number);
  const [address, setAddress] = useState(settings.address);
  const [addsTax, setAddsTax] = useState<"yes" | "no" | undefined>(
    rate ? "yes" : settings.answered_tax ? "no" : undefined
  );
  const [percent, setPercent] = useState(rate?.percent ?? "");
  const [rateName, setRateName] = useState(rate?.name ?? "");
  const [taxNumber, setTaxNumber] = useState(settings.tax_number);
  const [bank, setBank] = useState(settings.bank ?? {});
  const [bankError, setBankError] = useState<TSettingsError | undefined>();
  const [days, setDays] = useState(settings.payment_days === null ? DEFAULT_DAYS : String(settings.payment_days));
  const [isOtherDays, setIsOtherDays] = useState(!USUAL_DAYS.includes(settings.payment_days ?? Number(DEFAULT_DAYS)));
  const [prefix, setPrefix] = useState(series.prefix);
  const [nextNumber, setNextNumber] = useState(String(series.next_number));
  const [picks, setPicks] = useState<Record<string, TPersonPick>>({});
  const [online, setOnline] = useState<"connect" | "later" | undefined>();
  // store hooks
  const { currentWorkspace } = useWorkspace();
  // hooks
  const { mutate: mutateSettings } = useBillingSettings(workspaceSlug);
  const { mutate: mutateRates } = useTaxRates(workspaceSlug);
  const { mutate: mutateClients } = useClients(workspaceSlug);
  const { reload: mutateSeries } = useNextNumber(workspaceSlug, true);
  const { t } = useTranslation();
  // derived values
  const numbers = { prefix: prefix.trim().toUpperCase(), next_number: Number(nextNumber.trim()) };
  const tryAgain = t("client_portal.common.try_again");
  const isReady = settings.missing.length === 0;
  const canUsePrefix = PREFIX.test(numbers.prefix) && WHOLE_NUMBER.test(nextNumber.trim());

  /** Runs a save and gives back what went wrong, in the way the wizard shows it. */
  const saving = async (save: () => Promise<unknown>): Promise<string | undefined> => {
    try {
      await save();
      return undefined;
    } catch (problem) {
      return getErrorMessage(problem, tryAgain);
    }
  };

  const saveSettings = async (data: Parameters<typeof billingService.updateSettings>[1]) => {
    await mutateSettings(await billingService.updateSettings(workspaceSlug, data), { revalidate: false });
  };

  const saveRate = async () => {
    const data = {
      name: rateName.trim() || t("billing_settings.wizard.rate_name", { percent: percent.replace("%", "").trim() }),
      percent: readPercent(percent),
      is_default: true,
    };
    // A used rate keeps its percentage, so another one is a new rate
    const isSame = rate && Number(rate.percent) === Number(data.percent);
    await (rate && (isSame || !rate.is_used)
      ? billingService.updateTaxRate(workspaceSlug, rate.id, data)
      : billingService.createTaxRate(workspaceSlug, data));
    await mutateRates();
    await saveSettings({ tax_number: taxNumber.trim() });
  };

  const removeRate = async () => {
    if (rate) await billingService.updateTaxRate(workspaceSlug, rate.id, { is_archived: true });
    await mutateRates();
    await saveSettings({ answered_tax: true });
  };

  const saveNumbers = async () => {
    if (numbers.prefix === series.prefix && numbers.next_number === series.next_number) return;
    const saved = await numberSeriesService.update(workspaceSlug, year, "invoice", numbers);
    await mutateSeries(saved, { revalidate: false });
  };

  const savePerson = async (clientId: string, pick: TPersonPick) => {
    if (pick.contactId === NOBODY) return;
    let { contactId } = pick;
    if (contactId === SOMEONE_NEW) {
      const email = pick.email.trim().toLowerCase();
      const person = { name: pick.name.trim(), email, invite: false };
      const { contacts } = await clientsService.addContact(workspaceSlug, clientId, person);
      contactId = contacts.find((contact) => contact.email.toLowerCase() === email)?.id ?? "";
      // From here it's a contact we have, also when the next step fails
      setPicks((current) => ({ ...current, [clientId]: { ...pick, contactId } }));
    }
    await clientsService.updateContact(workspaceSlug, clientId, contactId, { handles_invoices: true });
  };

  const savePeople = async () => {
    try {
      // One after another, so the first that fails is the one to talk about
      for (const client of clients) {
        const pick = picks[client.id];
        if (!pick || client.contacts.some(({ handles_invoices }) => handles_invoices)) continue;
        // oxlint-disable-next-line no-await-in-loop
        await savePerson(client.id, pick);
      }
    } finally {
      await mutateClients();
    }
  };

  const goToStripe = async (): Promise<string | undefined> => {
    try {
      const { url } = await paymentsService.connect(workspaceSlug);
      if (!url) return undefined;
      rememberSetup(workspaceSlug);
      window.location.assign(url);
      // The page goes away, so the button stays busy until then
      return await new Promise(() => undefined);
    } catch (problem) {
      return getErrorMessage(problem, tryAgain);
    }
  };

  const checkNumbers = () => {
    if (!PREFIX.test(numbers.prefix)) return t("number_series.wrong_prefix");
    if (!WHOLE_NUMBER.test(nextNumber.trim())) return t("number_series.wrong_number");
    if (numbers.next_number < series.next_number) return t("number_series.too_low", { number: series.next_number });
    return undefined;
  };

  const checkPeople = () => {
    const wrong = clients.find(({ id }) => {
      const pick = picks[id] ?? NO_PICK;
      return pick.contactId === SOMEONE_NEW && !(pick.name.trim() && looksLikeEmail(pick.email));
    });
    return wrong && t("billing_settings.wizard.people_wrong", { client: wrong.name });
  };

  const steps: TWizardStep[] = [
    {
      id: "who",
      title: t("billing_settings.wizard.who_question"),
      description: t("billing_settings.wizard.who_description"),
      shortcut: "enter",
      validate: () => (legalName.trim() ? undefined : t("billing_settings.missing.legal_name")),
      onContinue: () =>
        saving(() => saveSettings({ legal_name: legalName.trim(), company_number: companyNumber.trim() })),
      content: (
        <div className="flex flex-col gap-4">
          <InputField
            size="lg"
            orientation="vertical"
            name="legal_name"
            autoComplete="organization"
            maxLength={200}
            label={t("billing_settings.you.legal_name")}
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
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
      ),
    },
    {
      id: "address",
      title: t("billing_settings.wizard.address_question"),
      description: t("billing_settings.wizard.address_description"),
      shortcut: "enter",
      validate: () =>
        address.line1.trim() && address.city.trim() && address.country
          ? undefined
          : t("billing_settings.wizard.address_required"),
      onContinue: () => saving(() => saveSettings({ address })),
      content: <AddressFields isOwn value={address} onChange={setAddress} />,
    },
    {
      id: "tax",
      title: t("billing_settings.wizard.tax_question"),
      description: t("billing_settings.wizard.tax_description"),
      validate: () => (addsTax ? undefined : t("billing_settings.wizard.tax_required")),
      onContinue: addsTax === "no" ? () => saving(removeRate) : undefined,
      content: (
        <WizardChoices
          options={[
            { value: "yes", label: t("billing_settings.wizard.tax_add") },
            { value: "no", label: t("billing_settings.wizard.tax_none") },
          ]}
          value={addsTax}
          onChange={(value) => setAddsTax(value === "yes" ? "yes" : "no")}
        />
      ),
    },
    ...(addsTax === "yes"
      ? [
          {
            id: "rate",
            title: t("billing_settings.wizard.rate_question"),
            description: t("billing_settings.wizard.rate_description"),
            shortcut: "enter" as const,
            validate: () => {
              if (readPercent(percent) === undefined) return t("billing_settings.tax.percent_wrong");
              return taxNumber.trim() ? undefined : t("billing_settings.missing.tax_number");
            },
            onContinue: () => saving(saveRate),
            content: (
              <div className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <InputField
                    size="lg"
                    orientation="vertical"
                    name="percent"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={8}
                    label={t("billing_settings.tax.percent")}
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                  />
                  <InputField
                    size="lg"
                    orientation="vertical"
                    name="rate_name"
                    autoComplete="off"
                    maxLength={60}
                    label={t("billing_settings.tax.name")}
                    placeholder={t("billing_settings.wizard.rate_name", { percent: percent.trim() || "21" })}
                    value={rateName}
                    onChange={(e) => setRateName(e.target.value)}
                  />
                </div>
                <InputField
                  size="lg"
                  orientation="vertical"
                  name="tax_number"
                  autoComplete="off"
                  maxLength={40}
                  label={t("billing_settings.you.tax_number")}
                  hint={t("billing_settings.wizard.tax_number_hint")}
                  value={taxNumber}
                  onChange={(e) => setTaxNumber(e.target.value)}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      id: "bank",
      title: t("billing_settings.wizard.bank_question"),
      description: t("billing_settings.wizard.bank_description"),
      shortcut: "enter",
      validate: () => {
        const { holder, iban, account_number } = cleanBank(bank);
        return holder && (iban || account_number) ? undefined : t("billing_settings.wizard.bank_required");
      },
      onContinue: async () => {
        setBankError(undefined);
        try {
          await saveSettings({ bank: cleanBank(bank) });
          return undefined;
        } catch (problem) {
          const message = getErrorMessage(problem, tryAgain);
          setBankError({ field: (problem as { field?: string } | undefined)?.field, message });
          return message;
        }
      },
      content: (
        <BankFields
          value={bank}
          onChange={(value) => {
            setBank(value);
            setBankError(undefined);
          }}
          // The wizard says what's wrong, and the field shows where
          error={bankError?.field ? bankError : undefined}
        />
      ),
    },
    {
      id: "days",
      title: t("billing_settings.wizard.days_question"),
      description: t("billing_settings.wizard.days_description"),
      onContinue: isOtherDays ? undefined : () => saving(() => saveSettings({ payment_days: Number(days) })),
      content: (
        <WizardChoices
          options={[
            ...USUAL_DAYS.map((count) => ({ value: String(count), label: t("billing_settings.days.days", { count }) })),
            { value: OTHER_DAYS, label: t("billing_settings.days.other") },
          ]}
          value={isOtherDays ? OTHER_DAYS : days}
          onChange={(value) => {
            setIsOtherDays(value === OTHER_DAYS);
            if (value !== OTHER_DAYS) setDays(value);
          }}
        />
      ),
    },
    ...(isOtherDays
      ? [
          {
            id: "other_days",
            title: t("billing_settings.wizard.days_question"),
            description: t("billing_settings.days.wrong"),
            shortcut: "enter" as const,
            validate: () => (readDays(days) === undefined ? t("billing_settings.days.wrong") : undefined),
            onContinue: () => saving(() => saveSettings({ payment_days: readDays(days) })),
            content: <WizardInput inputMode="numeric" maxLength={3} value={days} onChange={setDays} />,
          },
        ]
      : []),
    ...(canConnect
      ? [
          {
            id: "online",
            title: t("payments.wizard.question"),
            description: t("payments.wizard.description"),
            canSkip: !online,
            onContinue: online === "connect" ? goToStripe : undefined,
            content: (
              <WizardChoices
                options={[
                  { value: "connect", label: t("payments.account.connect") },
                  { value: "later", label: t("payments.wizard.later"), description: t("payments.wizard.later_hint") },
                ]}
                value={online}
                onChange={(value) => setOnline(value === "connect" ? "connect" : "later")}
              />
            ),
          },
        ]
      : []),
    {
      id: AFTER_ONLINE,
      title: t("billing_settings.wizard.numbers_question"),
      description: t("billing_settings.wizard.numbers_description"),
      shortcut: "enter",
      validate: checkNumbers,
      onContinue: () => saving(saveNumbers),
      content: (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              size="lg"
              orientation="vertical"
              name="prefix"
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={8}
              label={t("number_series.prefix")}
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="next_number"
              inputMode="numeric"
              autoComplete="off"
              maxLength={9}
              label={t("number_series.next_number")}
              value={nextNumber}
              onChange={(e) => setNextNumber(e.target.value)}
              data-wizard-focus=""
            />
          </div>
          <output className="min-h-6 text-body-md-medium break-all text-primary tabular-nums">
            {canUsePrefix &&
              t("billing_settings.numbers.example", {
                number: getNumberExample({ ...series, ...numbers }, nextNumber.trim(), year),
              })}
          </output>
        </div>
      ),
    },
    {
      id: "people",
      title: t("billing_settings.wizard.people_question"),
      description: t(
        clients.length ? "billing_settings.wizard.people_description" : "billing_settings.wizard.people_none"
      ),
      shortcut: "enter",
      validate: checkPeople,
      onContinue: () => saving(savePeople),
      content: clients.length ? (
        <PeopleFields
          clients={clients}
          picks={picks}
          onChange={(clientId, pick) => setPicks((current) => ({ ...current, [clientId]: pick }))}
        />
      ) : null,
    },
    {
      id: "sample",
      title: t("billing_settings.wizard.sample_question"),
      description: t("billing_settings.wizard.sample_description"),
      content: (
        <InvoiceSample
          settings={settings}
          rate={rate}
          currency={currentWorkspace?.currency ?? "USD"}
          number={getNumberExample(series, String(series.next_number), year)}
        />
      ),
    },
  ];

  return (
    <Wizard
      isOpen={isOpen}
      title={t("billing_settings.wizard.title")}
      steps={steps}
      startAt={startAt}
      submitLabel={t("billing_settings.wizard.finish")}
      onSubmit={() => Promise.resolve(undefined)}
      onClose={onClose}
      onClosed={onRestart}
      // Every answer is saved when they move on, so leaving is always fine
      hasChanges={false}
      done={
        isReady
          ? {
              title: t("billing_settings.wizard.done_title"),
              description: t("billing_settings.wizard.done_description"),
              primaryAction: {
                label: t("billing_settings.wizard.go_to_invoices"),
                nativeButton: false,
                render: <Link href={`/${workspaceSlug}/invoices/`} onClick={onClose} />,
              },
            }
          : {
              title: t("billing_settings.wizard.done_missing"),
              description: t("billing_settings.wizard.done_missing_description"),
              primaryAction: {
                label: t("billing_settings.wizard.see_missing"),
                nativeButton: false,
                render: <Link href={`/${workspaceSlug}/settings/billing/`} onClick={onClose} />,
              },
            }
      }
    />
  );
});

/** The questions to answer before the first invoice. Every answer is kept, so people can stop halfway and go on later. */
export const SetupWizard = observer(function SetupWizard(props: TProps) {
  const { workspaceSlug, isOpen, onClose, startAt } = props;
  // hooks
  const { run, restart } = useWizardRun();
  const { data: settings } = useBillingSettings(workspaceSlug);
  const { data: rates } = useTaxRates(workspaceSlug);
  const { series, year } = useNextNumber(workspaceSlug, true);
  const { data: clients } = useClients(workspaceSlug);
  const { data: account, error: accountError } = usePaymentAccount(workspaceSlug);

  // Without an answer about Stripe the other questions still work
  if (!settings || !rates || !series || !(account || accountError)) return isOpen ? <PortalListLoader /> : null;
  return (
    <SetupSteps
      key={run}
      workspaceSlug={workspaceSlug}
      isOpen={isOpen}
      onClose={onClose}
      onRestart={restart}
      startAt={startAt}
      canConnect={Boolean(account?.is_offered && !account.state)}
      settings={settings}
      rate={rates.find(({ is_default }) => is_default)}
      series={series}
      year={year}
      clients={(clients ?? []).filter(({ archived_at }) => !archived_at)}
    />
  );
});
