/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, showErrorToast } from "./helper";

const clientsService = new ClientsService();

const NEW_PROJECT = "new";

type Props = {
  workspaceSlug: string;
  clients: TClientCompany[];
  onClose: () => void;
  onSaved: (client: TClientCompany) => void;
};

const NewClientForm = observer(function NewClientForm(props: Props) {
  const { workspaceSlug, clients, onClose, onSaved } = props;
  // states
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [projectId, setProjectId] = useState(NEW_PROJECT);
  const [shares, setShares] = useState<"new" | "all">("new");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // store hooks
  const { joinedProjectIds, getProjectById, fetchProjects } = useProject();
  const { fetchUserProjectPermissions } = useUserPermissions();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const isNewProject = projectId === NEW_PROJECT;
  const isShared = clients.some((client) => client.project_ids.includes(projectId));

  let hint: string | undefined;
  if (isNewProject) hint = t("client_portal.clients.sees_description");
  else if (isShared) hint = t("client_portal.clients.shared_project_description");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) {
      setErrors({
        name: name.trim() ? undefined : t("client_portal.clients.name_required"),
        email: email.trim() ? undefined : t("client_portal.people.email_required"),
      });
      return;
    }
    setIsSubmitting(true);
    try {
      const client = await clientsService.createClient(workspaceSlug, {
        name: name.trim(),
        email: email.trim(),
        project_id: isNewProject ? null : projectId,
        share_existing: !isNewProject && !isShared && shares === "all",
      });
      setToast({
        type: "success",
        title: t("client_portal.people.invited_toast"),
        message: t("client_portal.people.invited_toast_message", { email: email.trim() }),
      });
      // The new project belongs in the sidebar right away
      if (isNewProject)
        void Promise.all([fetchProjects(workspaceSlug), fetchUserProjectPermissions(workspaceSlug)]).catch(() => {});
      onSaved(client);
    } catch (error) {
      const field = (error as { field?: string } | undefined)?.field;
      if (field === "name" || field === "email")
        setErrors({ [field]: getErrorMessage(error, t("client_portal.common.try_again")) });
      else showErrorToast(t("client_portal.people.not_invited"), error, t("client_portal.common.try_again"));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("client_portal.clients.invite")}</DialogTitle>
            <DialogDescription>{t("client_portal.clients.invite_description")}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              label={t("client_portal.clients.name")}
              placeholder={t("client_portal.clients.name_placeholder")}
              required
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((current) => ({ ...current, name: undefined }));
              }}
              error={errors.name}
            />
            <InputField
              size="lg"
              orientation="vertical"
              type="email"
              name="email"
              label={t("client_portal.people.email")}
              placeholder="name@company.com"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setErrors((current) => ({ ...current, email: undefined }));
              }}
              error={errors.email}
            />
            <SelectField
              size="lg"
              label={t("common.project")}
              hint={hint}
              options={[
                { value: NEW_PROJECT, label: t("client_portal.clients.new_project") },
                ...joinedProjectIds.map((id) => ({ value: id, label: getProjectById(id)?.name ?? "" })),
              ]}
              value={projectId}
              onValueChange={(value) => setProjectId(value ?? NEW_PROJECT)}
            />
            {!isNewProject && !isShared && (
              <RadioGroupField
                size="lg"
                density="comfortable"
                name="shares"
                label={t("client_portal.clients.share_question", { project: getProjectById(projectId)?.name ?? "" })}
                value={shares}
                onValueChange={(value) => setShares(value as "new" | "all")}
              >
                <RadioGroupFieldOption
                  value="new"
                  label={t("client_portal.clients.share_new")}
                  description={t("client_portal.clients.share_new_description")}
                />
                <RadioGroupFieldOption
                  value="all"
                  label={t("client_portal.clients.share_all")}
                  description={t("client_portal.clients.share_all_description")}
                />
              </RadioGroupField>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.people.send_invitation")}
          loading={isSubmitting}
        />
      </DialogActions>
    </form>
  );
});

/** One form for a new client. Libertino makes the project, opens it to them and sends the invitation. */
export function NewClientModal(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="md">
        <NewClientForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
