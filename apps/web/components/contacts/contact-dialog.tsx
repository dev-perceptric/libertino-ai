/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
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
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TContact, TContactPayload } from "@plane/types";
// components
import { looksLikeEmail } from "@/components/client-portal/team/helper";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useClients } from "@/hooks/use-clients";
import { useReloadContacts } from "@/hooks/use-contacts";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import type { TAnswerError } from "@/services/answers.service";
import { ContactService } from "@/services/contact.service";

const contactService = new ContactService();

const NO_COMPANY = "none";
const MAX_NAME = 255;
const MAX_JOB_TITLE = 120;
const MAX_PHONE = 40;
const MAX_NOTE = 2000;

type Props = {
  workspaceSlug: string;
  /** Someone to change. Nothing: a new person */
  contact?: TContact;
  /** Where they work, when that's known already */
  companyId?: string;
  isOpen: boolean;
  onSaved?: (contact: TContact) => void;
  onClose: () => void;
};

const ContactForm = observer(function ContactForm(props: Omit<Props, "isOpen">) {
  const { workspaceSlug, contact, companyId, onSaved, onClose } = props;
  // states
  const [data, setData] = useState<TContactPayload>({
    name: contact?.name ?? "",
    email: contact?.email ?? "",
    company_id: contact ? (contact.company?.id ?? null) : (companyId ?? null),
    job_title: contact?.job_title ?? "",
    phone: contact?.phone ?? "",
    note: contact?.note ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  // refs
  const inputs = useRef<Record<string, HTMLElement | null>>({});
  // store hooks
  const { seesSome } = useMoneyAccess(workspaceSlug);
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const reload = useReloadContacts();
  const { t } = useTranslation();
  // derived values
  const companies = (clients ?? []).filter(({ id, archived_at }) => !archived_at || id === data.company_id);
  // Then they go by the name of their account
  const hasJoined = contact?.portal === "joined";

  useEffect(() => {
    const [field] = Object.keys(errors);
    if (field) inputs.current[field]?.focus();
  }, [errors]);

  const change = (field: keyof TContactPayload, value: string | null): void => {
    setData((current) => ({ ...current, [field]: value }));
    setErrors({});
  };

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!looksLikeEmail(data.email.trim())) {
      setErrors({ email: t("contacts.form.email_invalid") });
      return;
    }
    setIsSaving(true);
    const { note, ...rest } = data;
    const { name, ...others } = rest;
    const payload = {
      ...others,
      ...(hasJoined ? {} : { name }),
      // Whoever can't read the note doesn't send an empty one over it
      ...(seesSome ? { note } : {}),
    };
    try {
      const saved = contact
        ? await contactService.update(workspaceSlug, contact.id, payload)
        : await contactService.add(workspaceSlug, { ...rest, note });
      void reload();
      onSaved?.(saved);
      onClose();
    } catch (error) {
      const { field, error: message } = error as TAnswerError;
      if (field && field in data && message) setErrors({ [field]: message });
      else showTimeError(t("contacts.not_saved"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  const renderInput = (
    field: "name" | "email" | "job_title" | "phone",
    maxLength: number,
    { type = "text", hint, isFixed }: { type?: string; hint?: string; isFixed?: boolean } = {}
  ) => (
    <InputField
      ref={(input) => {
        inputs.current[field] = input;
      }}
      size="lg"
      orientation="vertical"
      type={type}
      name={`contact_${field}`}
      autoComplete="off"
      label={t(`contacts.fields.${field}`)}
      hint={hint}
      maxLength={maxLength}
      value={data[field]}
      error={errors[field]}
      readOnly={isFixed}
      onChange={(e) => change(field, e.target.value)}
    />
  );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(contact ? "contacts.edit_title" : "contacts.add")}</DialogTitle>
            {!contact && <DialogDescription>{t("contacts.form.no_email_sent")}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {renderInput("name", MAX_NAME, {
              hint: hasJoined ? t("contacts.form.own_name") : undefined,
              isFixed: hasJoined,
            })}
            {renderInput("email", MAX_NAME, {
              type: "email",
              hint: hasJoined ? t("contacts.form.signs_in") : undefined,
            })}
            <SelectField
              size="lg"
              label={t("contacts.fields.company")}
              options={[
                { value: NO_COMPANY, label: t("contacts.stages.none") },
                ...companies.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              value={data.company_id ?? NO_COMPANY}
              error={errors.company_id}
              onValueChange={(id) => change("company_id", id && id !== NO_COMPANY ? id : null)}
            />
            {renderInput("job_title", MAX_JOB_TITLE)}
            {renderInput("phone", MAX_PHONE, { type: "tel" })}
            {seesSome && (
              <TextAreaField
                size="lg"
                autoResize
                maxRows={6}
                name="contact_note"
                label={t("contacts.fields.note")}
                hint={t("contacts.form.note_hint")}
                maxLength={MAX_NOTE}
                value={data.note}
                error={errors.note}
                onChange={(e) => change("note", e.target.value)}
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
          variant="primary"
          size="md"
          stretch="auto"
          label={t(contact ? "client_portal.common.save" : "contacts.add")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** Saves someone the team talks to. They don't hear about it. */
export function ContactDialog(props: Props) {
  const { isOpen, onClose, ...form } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <ContactForm {...form} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
