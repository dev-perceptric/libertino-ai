/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TClientDetailsPayload, TClientStage } from "@plane/types";
// components
import { useMoney } from "@/components/budgets/helper";
import { TextCell } from "@/components/budgets/lines/text-cell";
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import { useTeam } from "@/hooks/use-team";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

const STAGES: readonly TClientStage[] = ["lead", "client", "past"];
const NOBODY = "nobody";
const MAX_WEBSITE = 255;
const MAX_PHONE = 40;
const MAX_NOTE = 2000;
const MINUTES_PER_HOUR = 60;

function Row(props: { label: string; children: ReactNode }) {
  const { label, children } = props;
  return (
    <div className="grid grid-cols-1 items-center gap-x-4 border-b border-subtle py-1 sm:grid-cols-[12rem_1fr]">
      <dt className="text-body-xs-medium text-tertiary max-sm:pt-1.5">{label}</dt>
      <dd className="flex min-h-10 min-w-0 flex-col justify-center text-body-sm-regular text-primary">{children}</dd>
    </div>
  );
}

type Props = {
  workspaceSlug: string;
  client: TClientCompany;
  canEdit: boolean;
  onChange: (client: TClientCompany) => void;
  /** Opens the dialog with the rate, the currency and the hours */
  onEditTerms?: () => void;
};

/** Who a client is and what was agreed with them. */
export const ClientDetails = observer(function ClientDetails(props: Props) {
  const { workspaceSlug, client, canEdit, onChange, onEditTerms } = props;
  // states
  const [note, setNote] = useState(client.note ?? "");
  // store hooks
  const team = useTeam();
  // hooks
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const { t } = useTranslation();
  // derived values
  const { owner } = client;
  const nothing = <span className="text-tertiary">–</span>;
  const isListed = !owner || team.some(({ id }) => id === owner.id);
  const getStage = (stage: TClientStage): string => t(`contacts.stages.${stage}`);

  const save = async (data: Partial<TClientDetailsPayload>): Promise<"saved" | "failed"> => {
    try {
      onChange(await clientsService.updateClient(workspaceSlug, client.id, data));
      return "saved";
    } catch (error) {
      showErrorToast(t("client_portal.clients.not_saved"), error, t("client_portal.common.try_again"));
      return "failed";
    }
  };

  const renderText = (field: "website" | "phone", maxLength: number, placeholder: string): ReactNode => {
    const label = t(`contacts.client.${field}`);
    if (!canEdit) return client[field] || nothing;
    return (
      <span className="-ms-3">
        <TextCell
          label={label}
          shown={client[field]}
          typed={client[field]}
          placeholder={placeholder}
          maxLength={maxLength}
          onSave={(text) => save({ [field]: text })}
        />
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <dl className="flex flex-col border-t border-subtle">
        <Row label={t("contacts.client.stage")}>
          {canEdit ? (
            <span className="-ms-2">
              <SelectField<TClientStage>
                variant="ghost"
                size="md"
                width="fit"
                aria-label={t("contacts.client.stage")}
                options={STAGES.map((value) => ({ value, label: getStage(value) }))}
                value={client.stage}
                onValueChange={(stage) => {
                  if (stage && stage !== client.stage) void save({ stage });
                }}
              />
            </span>
          ) : (
            getStage(client.stage)
          )}
        </Row>
        <Row label={t("contacts.client.owner")}>
          {canEdit ? (
            <span className="-ms-2">
              <SelectField
                variant="ghost"
                size="md"
                width="fit"
                aria-label={t("contacts.client.owner")}
                options={[
                  { value: NOBODY, label: t("deals.fields.nobody") },
                  ...[...(isListed ? [] : [owner]), ...team].map(({ id, name }) => ({ value: id, label: name })),
                ]}
                value={owner?.id ?? NOBODY}
                onValueChange={(id) => {
                  if (id && id !== (owner?.id ?? NOBODY)) void save({ owner_id: id === NOBODY ? null : id });
                }}
              />
            </span>
          ) : (
            (owner?.name ?? nothing)
          )}
        </Row>
        <Row label={t("contacts.client.website")}>
          {renderText("website", MAX_WEBSITE, t("contacts.client.website_placeholder"))}
        </Row>
        <Row label={t("contacts.client.phone")}>
          {renderText("phone", MAX_PHONE, t("contacts.client.phone_placeholder"))}
        </Row>
        <Row label={t("budgets.client_currency")}>{client.currency}</Row>
        {client.hourly_rate !== undefined && (
          <Row label={t("time.client.hourly_rate", { currency: client.currency })}>
            {client.hourly_rate === null ? nothing : formatMoney(client.hourly_rate, client.currency)}
          </Row>
        )}
        <Row label={t("contacts.client.monthly_hours")}>
          {client.monthly_hours === null ? nothing : formatDuration(client.monthly_hours * MINUTES_PER_HOUR)}
        </Row>
      </dl>
      {onEditTerms && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("contacts.client.edit_terms")}
            onClick={onEditTerms}
          />
        </span>
      )}
      {canEdit ? (
        <TextAreaField
          size="lg"
          autoResize
          name="client_note"
          label={t("contacts.client.note")}
          hint={t("contacts.client.note_hint")}
          maxLength={MAX_NOTE}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          // Like the fields above, it saves when you leave it
          onBlur={() => {
            if (note.trim() !== (client.note ?? "")) void save({ note: note.trim() });
          }}
        />
      ) : (
        client.note && (
          <div className="flex flex-col gap-1">
            <h3 className="text-body-xs-medium text-tertiary">{t("contacts.client.note")}</h3>
            <p className="text-body-sm-regular break-words whitespace-pre-wrap text-primary">{client.note}</p>
          </div>
        )
      )}
    </div>
  );
});
