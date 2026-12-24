/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TClientReminders, TReminderPlan } from "@plane/types";
// components
import { SettingsForm } from "@/components/billing-settings/section";
import { TimezoneSelect } from "@/components/global/timezone-select";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { remindersService, useClientReminders, useReminderPlans } from "@/hooks/use-reminders";

const USUAL = "usual";
const NONE = "none";
const OURS = "ours";
const OTHER = "other";

type TFormProps = {
  reminders: TClientReminders;
  plans: TReminderPlan[];
  canEdit: boolean;
  onSave: (data: Partial<TClientReminders>) => Promise<void>;
};

function RemindersForm({ reminders, plans, canEdit, onSave }: TFormProps) {
  const { plan_id, gets_reminders, timezone, default_timezone } = reminders;
  const saved = gets_reminders ? (plan_id ?? USUAL) : NONE;
  // states
  const [picked, setPicked] = useState(saved);
  const [isOther, setIsOther] = useState(Boolean(timezone));
  const [zone, setZone] = useState(timezone || default_timezone);
  // hooks
  const { t } = useTranslation();
  // derived values
  const usual = plans.find(({ is_default }) => is_default);
  const newZone = isOther ? zone : "";

  return (
    <SettingsForm
      title={t("invoice_reminders.client.title")}
      description={t("invoice_reminders.client.description")}
      isReadOnly={!canEdit}
      isChanged={picked !== saved || newZone !== timezone}
      onSave={() =>
        onSave({
          gets_reminders: picked !== NONE,
          // Which plan it was stays, for when they get reminders again
          ...(picked !== NONE && { plan_id: picked === USUAL ? null : picked }),
          timezone: newZone,
        })
      }
    >
      {(error) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              size="lg"
              label={t("invoice_reminders.client.plan")}
              disabled={!canEdit}
              options={[
                { value: USUAL, label: t("invoice_reminders.client.usual", { name: usual?.name ?? "" }) },
                ...plans.filter(({ is_default }) => !is_default).map(({ id, name }) => ({ value: id, label: name })),
                { value: NONE, label: t("invoice_reminders.client.none") },
              ]}
              value={picked}
              onValueChange={(value) => setPicked(value ?? USUAL)}
            />
            <SelectField
              size="lg"
              label={t("invoice_reminders.client.timezone")}
              hint={t("invoice_reminders.client.timezone_hint")}
              disabled={!canEdit}
              options={[
                {
                  value: OURS,
                  label: t("invoice_reminders.client.timezone_ours", { timezone: getCity(default_timezone) }),
                },
                { value: OTHER, label: t("invoice_reminders.client.timezone_other") },
              ]}
              value={isOther ? OTHER : OURS}
              onValueChange={(value) => setIsOther(value === OTHER)}
            />
          </div>
          {isOther && (
            <TimezoneSelect
              fieldLabel={t("invoice_reminders.client.timezone_other")}
              value={zone}
              onChange={setZone}
              disabled={!canEdit}
              size="lg"
            />
          )}
          {error && (
            <p role="alert" className="text-body-xs-regular text-danger-primary">
              {error.message}
            </p>
          )}
        </>
      )}
    </SettingsForm>
  );
}

/** "Europe/Amsterdam" is "Amsterdam", and "America/New_York" is "New York". */
const getCity = (timezone: string): string => (timezone.split("/").at(-1) ?? timezone).replaceAll("_", " ");

/** What one client gets when an invoice stays open, and in whose morning. */
export function ClientReminders({ workspaceSlug, clientId }: { workspaceSlug: string; clientId: string }) {
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const { data: reminders, error, mutate } = useClientReminders(workspaceSlug, clientId);
  const { data: plans, error: plansError, mutate: mutatePlans } = useReminderPlans(workspaceSlug);

  if (!reminders || !plans) {
    const retry = () => void Promise.all([mutate(), mutatePlans()]);
    return (error ?? plansError) ? <PortalLoadError onRetry={retry} /> : <PortalListLoader />;
  }
  return (
    <RemindersForm
      key={JSON.stringify(reminders)}
      reminders={reminders}
      plans={plans.plans}
      canEdit={seesAll}
      onSave={async (data) => {
        await mutate(await remindersService.updateClient(workspaceSlug, clientId, data), { revalidate: false });
        void mutatePlans();
      }}
    />
  );
}
