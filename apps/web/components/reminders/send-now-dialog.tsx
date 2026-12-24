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
import type { TInvoice, TInvoiceReminders } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
import { today } from "@/components/time-tracking/helper";
// hooks
import { remindersService } from "@/hooks/use-reminders";
// local imports
import type { TReminderAbout } from "./helper";
import { LONGEST_SUBJECT, LONGEST_TEXT, REMINDER_WORDS } from "./helper";
import { ReminderPreview } from "./reminder-preview";

type TFormProps = {
  workspaceSlug: string;
  invoice: Pick<TInvoice, "id"> & TReminderAbout;
  reminders: TInvoiceReminders;
  onSent: (reminders: TInvoiceReminders) => void;
  onClose: () => void;
};

function SendNowForm({ workspaceSlug, invoice, reminders, onSent, onClose }: TFormProps) {
  const { addresses, now } = reminders;
  // states
  const [subject, setSubject] = useState(now?.subject ?? "");
  const [text, setText] = useState(now?.text ?? "");
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    if (!subject.trim() || !text.trim()) return setError(t("invoice_reminders.plan.text_required"));
    setError(undefined);
    setIsSaving(true);
    try {
      const data = { action: "send_now" as const, subject: subject.trim(), text: text.trim() };
      onSent(await remindersService.changeInvoice(workspaceSlug, invoice.id, data, today()));
      setToast({ type: "success", title: t("invoice_reminders.invoice.sent") });
      onClose();
    } catch (problem) {
      setError((problem as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("invoice_reminders.now.title")}
      description={
        addresses.length
          ? t("invoice_reminders.now.to", { addresses: addresses.join(", ") })
          : t("invoice_reminders.now.nobody", { client: invoice.client_name })
      }
      submitLabel={t("invoice_reminders.now.send")}
      isSaving={isSaving}
      isDisabled={!addresses.length}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="subject"
        autoComplete="off"
        maxLength={LONGEST_SUBJECT}
        label={t("invoice_reminders.plan.subject")}
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
      />
      <TextAreaField
        size="lg"
        name="text"
        autoResize
        rows={5}
        maxRows={12}
        maxLength={LONGEST_TEXT}
        label={t("invoice_reminders.plan.text")}
        description={t("invoice_reminders.plan.words", { words: REMINDER_WORDS })}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {(subject.trim() || text.trim()) && (
        <section aria-labelledby="reminder-preview" className="flex flex-col gap-2">
          <h3 id="reminder-preview" className="text-body-xs-medium text-secondary">
            {t("invoice_reminders.plan.preview")}
          </h3>
          <ReminderPreview days={0} subject={subject} text={text} invoice={invoice} />
        </section>
      )}
    </DialogForm>
  );
}

/** A reminder that goes out right now, with a text someone can change first. */
export function SendNowDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose} size="md">
      <SendNowForm {...form} />
    </FormDialog>
  );
}
