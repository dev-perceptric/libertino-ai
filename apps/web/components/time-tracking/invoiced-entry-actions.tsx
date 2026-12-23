/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { LockOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntry } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";

const timeTrackingService = new TimeTrackingService();

type Props = { workspaceSlug: string; entry: TTimeEntry };

function NoteForm({ workspaceSlug, entry, onClose }: Props & { onClose: () => void }) {
  // states
  const [note, setNote] = useState(entry.note);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  // derived values
  const { invoice } = entry;

  const handleSubmit = async () => {
    setIsSaving(true);
    try {
      await timeTrackingService.updateEntry(workspaceSlug, entry.id, { note: note.trim() });
      void reloadTime();
      onClose();
    } catch (problem) {
      setError((problem as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("time.form.edit")}
      description={invoice ? t("invoices.time.locked_number", { number: invoice.number }) : t("invoices.time.locked")}
      submitLabel={t("time.form.save")}
      isSaving={isSaving}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="note"
        autoComplete="off"
        label={t("time.form.note")}
        placeholder={t("time.form.note_placeholder")}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {invoice && (
        <Link
          href={`/${workspaceSlug}/invoices/${invoice.id}/`}
          className="w-fit rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
        >
          {t("invoices.time.open", { number: invoice.number })}
        </Link>
      )}
    </DialogForm>
  );
}

/** Time a client has on an invoice doesn't change anymore. Says why, and leaves the note open. */
export function InvoicedEntryActions(props: Props) {
  const { invoice } = props.entry;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();

  return (
    <>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label={invoice ? t("invoices.time.locked_number", { number: invoice.number }) : t("invoices.time.locked")}
        icon={<Icon icon={LockOutline} />}
        onClick={() => setIsOpen(true)}
      />
      <FormDialog isOpen={isOpen} onClose={() => setIsOpen(false)}>
        <NoteForm {...props} onClose={() => setIsOpen(false)} />
      </FormDialog>
    </>
  );
}
