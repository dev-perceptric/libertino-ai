/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TContact } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useReloadContacts } from "@/hooks/use-contacts";
// services
import type { TAnswerError } from "@/services/answers.service";
import { ContactService } from "@/services/contact.service";

const contactService = new ContactService();

/** What goes, as the server counts it. */
const PARTS = ["contacts", "comments", "requests"] as const;
const PROPOSAL = "proposal";

type Props = {
  workspaceSlug: string;
  contact: TContact;
  isOpen: boolean;
  onRemoved: () => void;
  onClose: () => void;
};

function RemoveForm(props: Omit<Props, "isOpen">) {
  const { workspaceSlug, contact, onRemoved, onClose } = props;
  // states
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const [isRemoving, setIsRemoving] = useState(false);
  // hooks
  const {
    data,
    error: loadError,
    mutate,
  } = useSWR(`CONTACT_REMOVAL_${contact.id}`, () => contactService.whatGoes(workspaceSlug, contact.id));
  const reload = useReloadContacts();
  const { t } = useTranslation();
  // derived values
  const name = contact.name || contact.email;
  const isSame = typed.trim().toLowerCase() === contact.email.toLowerCase();

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!isSame) {
      setError(t("contacts.remove_person.not_same", { email: contact.email }));
      return;
    }
    setIsRemoving(true);
    try {
      await contactService.forget(workspaceSlug, contact.id, typed.trim());
      setToast({ type: "success", title: t("contacts.remove_person.done", { name }) });
      void reload();
      onRemoved();
    } catch (removeError) {
      setError((removeError as TAnswerError).error ?? t("client_portal.common.try_again"));
      setIsRemoving(false);
    }
  };

  const renderWhat = () => {
    if (!data) return loadError ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    const stays = data.stays.filter(({ count }) => count);
    return (
      <div className="flex flex-col gap-3 text-body-sm-regular text-secondary">
        <div>
          <p className="text-body-sm-medium text-primary">{t("contacts.remove_person.goes")}</p>
          <ul className="list-disc ps-5">
            {PARTS.filter((part) => data[part]).map((part) => (
              <li key={part}>{t(`contacts.remove_person.${part}`, { count: data[part] })}</li>
            ))}
            <li>{t("contacts.remove_person.history")}</li>
          </ul>
        </div>
        {(stays.length > 0 || data.is_colleague) && (
          <div>
            <p className="text-body-sm-medium text-primary">{t("contacts.remove_person.stays")}</p>
            <ul className="list-disc ps-5">
              {stays.map(({ kind, count }) => (
                <li key={kind}>
                  {t(`contacts.remove_person.${kind === PROPOSAL ? "proposals" : "documents"}`, { count })}
                </li>
              ))}
              {data.is_colleague && <li>{t("contacts.remove_person.colleague")}</li>}
            </ul>
          </div>
        )}
        <p>{t("contacts.remove_person.own_notes")}</p>
      </div>
    );
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("contacts.remove_person.title", { name })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {renderWhat()}
            {data && (
              <InputField
                size="lg"
                orientation="vertical"
                name="confirm_email"
                autoComplete="off"
                label={t("contacts.remove_person.type", { email: contact.email })}
                value={typed}
                error={error}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setError(undefined);
                }}
              />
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
          variant="danger"
          size="md"
          stretch="auto"
          label={t("contacts.remove_person.action")}
          loading={isRemoving}
          disabled={!data}
        />
      </DialogActions>
    </form>
  );
}

/** For someone who asks to be forgotten. It says what goes and what stays before anything happens. */
export function RemovePersonDialog(props: Props) {
  const { isOpen, onClose, ...form } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <RemoveForm {...form} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
