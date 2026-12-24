/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalProblem } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// hooks
import { proposalService } from "@/hooks/use-proposals";

type Props = {
  workspaceSlug: string;
  proposal: TProposal;
  isOpen: boolean;
  onAdded: (proposal: TProposal) => void;
  onClose: () => void;
};

function AddForm({ workspaceSlug, proposal, onAdded, onClose }: Omit<Props, "isOpen">) {
  const { contacts, recipients } = proposal;
  // states
  const [contactId, setContactId] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  // derived values
  // Whoever has a new address since doesn't have it yet
  const others = contacts.filter(
    ({ id, email }) => !recipients.some((one) => one.contact_id === id && one.email === email.trim().toLowerCase())
  );

  const handleSubmit = async (): Promise<void> => {
    const contact = others.find(({ id }) => id === contactId);
    if (!contact) {
      setError(t("proposals.send.who_missing"));
      return;
    }
    setIsSaving(true);
    try {
      onAdded(await proposalService.addRecipient(workspaceSlug, proposal.id, contact.id));
      setToast({ type: "success", title: t("proposals.team.added", { name: contact.name || contact.email }) });
      onClose();
      return;
    } catch (problem) {
      setError(((problem ?? {}) as TProposalProblem).error ?? t("client_portal.common.try_again"));
    }
    setIsSaving(false);
  };

  return (
    <DialogForm
      title={t("proposals.team.add_title")}
      description={t("proposals.team.add_text")}
      submitLabel={t("proposals.team.add_submit")}
      isSaving={isSaving}
      isDisabled={!others.length}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      {others.length ? (
        <div data-wrong={error ? "" : undefined}>
          <RadioGroupField
            name="contact"
            size="lg"
            density="comfortable"
            label={t("proposals.team.add_who")}
            error={error}
            value={contactId}
            onValueChange={(id) => {
              setContactId(id);
              setError(undefined);
            }}
          >
            {others.map(({ id, name, email, can_approve }) => (
              <RadioGroupFieldOption
                key={id}
                value={id}
                label={name || email}
                description={can_approve ? name && email : t("proposals.send.cannot_approve")}
                disabled={!can_approve}
              />
            ))}
          </RadioGroupField>
        </div>
      ) : (
        <p className="text-body-sm-regular text-secondary">{t("proposals.team.add_nobody")}</p>
      )}
    </DialogForm>
  );
}

/** Sends a proposal that's out already to one more person at the client. */
export function AddRecipientDialog({ isOpen, ...props }: Props) {
  return (
    <FormDialog isOpen={isOpen} onClose={props.onClose}>
      <AddForm {...props} />
    </FormDialog>
  );
}
