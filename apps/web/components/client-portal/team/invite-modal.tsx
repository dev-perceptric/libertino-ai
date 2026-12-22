/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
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
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany } from "@plane/types";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, showErrorToast } from "./helper";

const clientsService = new ClientsService();

type Props = {
  workspaceSlug: string;
  client: TClientCompany;
  onClose: () => void;
  onSaved: (client: TClientCompany) => void;
};

function InviteForm(props: Props) {
  const { workspaceSlug, client, onClose, onSaved } = props;
  // states
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // plane hooks
  const { t } = useTranslation();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setEmailError(t("client_portal.people.email_required"));
      return;
    }
    setIsSubmitting(true);
    try {
      const updated = await clientsService.invite(workspaceSlug, client.id, { name: name.trim(), email: email.trim() });
      setToast({
        type: "success",
        title: t("client_portal.people.invited_toast"),
        message: t("client_portal.people.invited_toast_message", { email: email.trim() }),
      });
      onSaved(updated);
    } catch (error) {
      if ((error as { field?: string } | undefined)?.field === "email")
        setEmailError(getErrorMessage(error, t("client_portal.common.try_again")));
      else showErrorToast(t("client_portal.people.not_invited"), error, t("client_portal.common.try_again"));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("client_portal.people.invite_title", { company: client.name })}</DialogTitle>
            <DialogDescription>{t("client_portal.people.invite_description")}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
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
                setEmailError(undefined);
              }}
              error={emailError}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              label={t("client_portal.people.name")}
              description={t("client_portal.people.name_description")}
              maxLength={255}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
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
}

export function InviteClientModal(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="md">
        <InviteForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
