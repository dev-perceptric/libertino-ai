/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */
import { useState } from "react";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, looksLikeEmail } from "./helper";

const clientsService = new ClientsService();

type TInviteChoice = "invite" | "save";

type Props = {
  workspaceSlug: string;
  client: TClientCompany;
  isOpen: boolean;
  onClose: () => void;
  onSaved: (client: TClientCompany) => void;
};

function InviteSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, client, isOpen, onClose, onSaved, onRestart } = props;
  // states
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [choice, setChoice] = useState<TInviteChoice>("invite");
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const isInviting = choice === "invite";

  const steps: TWizardStep[] = [
    {
      id: "email",
      title: t("documents.people.email_question"),
      shortcut: "enter",
      validate: () => (looksLikeEmail(email) ? undefined : t("client_portal.people.email_required")),
      content: (
        <WizardInput type="email" name="email" placeholder="name@company.com" value={email} onChange={setEmail} />
      ),
    },
    {
      id: "name",
      title: t("client_portal.people.name_question"),
      description: t("client_portal.people.name_description"),
      shortcut: "enter",
      content: <WizardInput name="name" maxLength={255} value={name} onChange={setName} />,
    },
    {
      id: "invite",
      title: t("documents.people.invite_question"),
      content: (
        <WizardChoices
          options={[
            {
              value: "invite",
              label: t("documents.people.invite_now"),
              description: t("documents.people.invite_now_description"),
            },
            {
              value: "save",
              label: t("documents.people.save_only"),
              description: t("documents.people.save_only_description"),
            },
          ]}
          value={choice}
          onChange={(value) => setChoice(value as TInviteChoice)}
        />
      ),
    },
  ];

  const handleSubmit = async () => {
    try {
      onSaved(
        await clientsService.addContact(workspaceSlug, client.id, {
          name: name.trim(),
          email: email.trim(),
          invite: isInviting,
        })
      );
      return undefined;
    } catch (error) {
      return {
        message: getErrorMessage(error, t("client_portal.common.try_again")),
        stepId: (error as { field?: string } | undefined)?.field,
      };
    }
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("documents.people.add_title", { company: client.name })}
      steps={steps}
      submitLabel={isInviting ? t("client_portal.people.send_invitation") : t("documents.people.save")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={Boolean(name.trim() || email.trim())}
      done={{
        title: isInviting ? t("client_portal.people.invited_toast") : t("documents.people.saved"),
        description: isInviting
          ? t("client_portal.people.invited_toast_message", { email: email.trim() })
          : t("documents.people.saved_description", { email: email.trim() }),
        primaryAction: { label: t("wizard.done"), onClick: onClose },
      }}
    />
  );
}

/** Asks for one more person at a client, step by step. They can be saved without an invitation. */
export function InviteWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <InviteSteps key={run} {...props} onRestart={restart} />;
}
