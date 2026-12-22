/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */
import { useState } from "react";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardInput } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, looksLikeEmail } from "./helper";

const clientsService = new ClientsService();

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
  // plane hooks
  const { t } = useTranslation();

  const steps: TWizardStep[] = [
    {
      id: "email",
      title: t("client_portal.people.email_question"),
      description: t("client_portal.people.invite_description"),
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
  ];

  const handleSubmit = async () => {
    try {
      onSaved(await clientsService.invite(workspaceSlug, client.id, { name: name.trim(), email: email.trim() }));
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
      title={t("client_portal.people.invite_title", { company: client.name })}
      steps={steps}
      submitLabel={t("client_portal.people.send_invitation")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={Boolean(name.trim() || email.trim())}
      done={{
        title: t("client_portal.people.invited_toast"),
        description: t("client_portal.people.invited_toast_message", { email: email.trim() }),
        primaryAction: { label: t("wizard.done"), onClick: onClose },
      }}
    />
  );
}

/** Asks for one more person at a client, step by step. */
export function InviteWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <InviteSteps key={run} {...props} onRestart={restart} />;
}
