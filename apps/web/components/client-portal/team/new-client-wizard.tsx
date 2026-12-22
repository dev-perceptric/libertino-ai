/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */
import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, looksLikeEmail } from "./helper";

const clientsService = new ClientsService();

const NEW_PROJECT = "new";

type Props = {
  workspaceSlug: string;
  clients: TClientCompany[];
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
};

const NewClientSteps = observer(function NewClientSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, clients, isOpen, onClose, onSaved, onRestart } = props;
  // states
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [projectId, setProjectId] = useState(NEW_PROJECT);
  const [shares, setShares] = useState("new");
  const [client, setClient] = useState<TClientCompany | undefined>();
  // router
  const router = useAppRouter();
  // store hooks
  const { joinedProjectIds, getProjectById, fetchProjects } = useProject();
  const { fetchUserProjectPermissions } = useUserPermissions();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const isNewProject = projectId === NEW_PROJECT;
  const isShared = (id: string) => clients.some((row) => row.project_ids.includes(id));
  const asksWhatToShare = !isNewProject && !isShared(projectId);

  const steps: TWizardStep[] = [
    {
      id: "name",
      title: t("client_portal.clients.name_question"),
      description: t("client_portal.clients.name_question_description"),
      shortcut: "enter",
      validate: () => (name.trim() ? undefined : t("client_portal.clients.name_required")),
      content: (
        <WizardInput
          name="name"
          maxLength={80}
          placeholder={t("client_portal.clients.name_placeholder")}
          value={name}
          onChange={setName}
        />
      ),
    },
    {
      id: "email",
      title: t("client_portal.people.email_question"),
      description: t("client_portal.clients.invite_description"),
      shortcut: "enter",
      validate: () => (looksLikeEmail(email) ? undefined : t("client_portal.people.email_required")),
      content: (
        <WizardInput type="email" name="email" placeholder="name@company.com" value={email} onChange={setEmail} />
      ),
    },
    {
      id: "project",
      title: t("client_portal.clients.project_question", { company: name.trim() }),
      description: t("client_portal.clients.project_question_description"),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={[
            {
              value: NEW_PROJECT,
              label: t("client_portal.clients.new_project"),
              description: t("client_portal.clients.sees_description"),
            },
            ...joinedProjectIds.map((id) => ({
              value: id,
              label: getProjectById(id)?.name ?? "",
              description:
                id === projectId && isShared(id) ? t("client_portal.clients.shared_project_description") : undefined,
            })),
          ]}
          value={projectId}
          onChange={setProjectId}
        />
      ),
    },
  ];
  if (asksWhatToShare)
    steps.push({
      id: "shares",
      title: t("client_portal.clients.share_question", { project: getProjectById(projectId)?.name ?? "" }),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={[
            {
              value: "new",
              label: t("client_portal.clients.share_new"),
              description: t("client_portal.clients.share_new_description"),
            },
            {
              value: "all",
              label: t("client_portal.clients.share_all"),
              description: t("client_portal.clients.share_all_description"),
            },
          ]}
          value={shares}
          onChange={setShares}
        />
      ),
    });

  const handleSubmit = async () => {
    try {
      const saved = await clientsService.createClient(workspaceSlug, {
        name: name.trim(),
        email: email.trim(),
        project_id: isNewProject ? null : projectId,
        share_existing: asksWhatToShare && shares === "all",
      });
      setClient(saved);
      onSaved();
      // The new project belongs in the sidebar right away
      if (isNewProject)
        void Promise.all([fetchProjects(workspaceSlug), fetchUserProjectPermissions(workspaceSlug)]).catch(() => {});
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
      title={t("client_portal.clients.invite")}
      steps={steps}
      submitLabel={t("client_portal.people.send_invitation")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={Boolean(name.trim() || email.trim())}
      done={{
        title: t("client_portal.people.invited_toast"),
        description: t("client_portal.people.invited_toast_message", { email: email.trim() }),
        primaryAction: {
          label: t("client_portal.clients.open_page"),
          onClick: () => {
            onClose();
            if (client) router.push(`/${workspaceSlug}/clients/${client.id}/`);
          },
        },
        secondaryAction: { label: t("client_portal.clients.invite_another"), onClick: onRestart },
      }}
    />
  );
});

/** Asks for a new client step by step. Libertino makes the project, opens it to them and sends the invitation. */
export function NewClientWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <NewClientSteps key={run} {...props} onRestart={restart} />;
}
