/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceProblem } from "@plane/types";
// components
import { looksLikeEmail } from "@/components/client-portal/team/helper";
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
// local imports
import { portalInvoiceService } from "./invoice-row";

type TFormProps = { source: TInvoiceSource; companyName: string; onClose: () => void };

function AskForm({ source, companyName, onClose }: TFormProps) {
  // In the portal we know who it is already
  const isStranger = source.token !== undefined;
  // states
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<{ text?: string; email?: string; form?: string }>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    const found = {
      ...(!text.trim() && { text: t("portal_invoices.ask.question_required") }),
      ...(isStranger && !looksLikeEmail(email.trim()) && { email: t("portal_invoices.ask.email_required") }),
    };
    setErrors(found);
    if (Object.keys(found).length) return;
    setIsSaving(true);
    try {
      await portalInvoiceService.ask(source, {
        text: text.trim(),
        ...(isStranger && { name: name.trim(), email: email.trim() }),
      });
      setToast({
        type: "success",
        title: t("portal_invoices.ask.sent_title"),
        message: t("portal_invoices.ask.sent", { name: companyName }),
      });
      onClose();
    } catch (problem) {
      const { error } = (problem ?? {}) as TInvoiceProblem;
      setErrors({ form: error ?? `${t("portal_invoices.ask.failed")}. ${t("client_portal.common.try_again")}` });
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("portal_invoices.ask.title")}
      description={t("portal_invoices.ask.description", { name: companyName })}
      submitLabel={t("portal_invoices.ask.send")}
      isSaving={isSaving}
      error={errors.form}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <TextAreaField
        size="lg"
        name="question"
        autoResize
        rows={4}
        maxRows={10}
        maxLength={2000}
        label={t("portal_invoices.ask.question")}
        value={text}
        error={errors.text}
        onChange={(e) => {
          setText(e.target.value);
          setErrors({});
        }}
      />
      {isStranger && (
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            size="lg"
            orientation="vertical"
            name="name"
            autoComplete="name"
            maxLength={120}
            label={t("portal_invoices.ask.name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <InputField
            size="lg"
            orientation="vertical"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={255}
            label={t("portal_invoices.ask.email")}
            value={email}
            error={errors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors({});
            }}
          />
        </div>
      )}
    </DialogForm>
  );
}

/** A question about an invoice, for the agency. */
export function AskDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <AskForm {...form} />
    </FormDialog>
  );
}
