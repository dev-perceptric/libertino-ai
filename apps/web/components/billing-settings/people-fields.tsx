/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";

export const NOBODY = "nobody";
export const SOMEONE_NEW = "new";

/** Who gets the invoices of one client: the id of a contact, somebody new, or nobody yet. */
export type TPersonPick = { contactId: string; name: string; email: string };

export const NO_PICK: TPersonPick = { contactId: NOBODY, name: "", email: "" };

type Props = {
  clients: TClientCompany[];
  picks: Record<string, TPersonPick>;
  onChange: (clientId: string, pick: TPersonPick) => void;
};

/** Pick a person for every client that has nobody for its invoices. */
export function PeopleFields(props: Props) {
  const { clients, picks, onChange } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
      {clients.map((client) => {
        const pick = picks[client.id] ?? NO_PICK;
        const current = client.contacts.filter(({ handles_invoices }) => handles_invoices);
        return (
          <li key={client.id} className="flex flex-col gap-3 py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <span className="min-w-0 text-body-sm-medium break-words text-primary">{client.name}</span>
              {current.length ? (
                <span className="text-body-sm-regular text-secondary">
                  {current.map(({ name, email }) => name || email).join(", ")}
                </span>
              ) : (
                <SelectField
                  size="lg"
                  width="fit"
                  aria-label={t("billing_settings.wizard.people_client", { client: client.name })}
                  options={[
                    { value: NOBODY, label: t("billing_settings.wizard.people_nobody") },
                    ...client.contacts.map(({ id, name, email }) => ({ value: id, label: name || email })),
                    { value: SOMEONE_NEW, label: t("billing_settings.wizard.people_new") },
                  ]}
                  value={pick.contactId}
                  onValueChange={(contactId) => onChange(client.id, { ...pick, contactId: contactId ?? NOBODY })}
                />
              )}
            </div>
            {!current.length && pick.contactId === SOMEONE_NEW && (
              <div className="grid gap-3 sm:grid-cols-2">
                <InputField
                  size="lg"
                  orientation="vertical"
                  autoComplete="off"
                  maxLength={100}
                  label={t("billing_settings.wizard.people_name")}
                  value={pick.name}
                  onChange={(e) => onChange(client.id, { ...pick, name: e.target.value })}
                />
                <InputField
                  size="lg"
                  orientation="vertical"
                  type="email"
                  autoComplete="off"
                  maxLength={254}
                  label={t("billing_settings.wizard.people_email")}
                  value={pick.email}
                  onChange={(e) => onChange(client.id, { ...pick, email: e.target.value })}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
