/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceProblem } from "@plane/types";
// hooks
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { DialogForm, FormDialog } from "./form-dialog";
import { HasDraft } from "./has-draft";

type TFormProps = {
  workspaceSlug: string;
  invoice: TInvoice;
  /** Gets the id of the new draft */
  onMade: (invoiceId: string) => void;
  onClose: () => void;
};

function FixForm({ workspaceSlug, invoice, onMade, onClose }: TFormProps) {
  const { number } = invoice;
  // states
  const [error, setError] = useState<string | undefined>();
  const [draftId, setDraftId] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    setIsSaving(true);
    setError(undefined);
    try {
      onMade((await invoiceService.fix(workspaceSlug, invoice.id)).id);
    } catch (reason) {
      const problem = (reason ?? {}) as TInvoiceProblem;
      if (problem.code === "has_draft") setDraftId(problem.id);
      else setError(problem.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("invoices.fix.title", { number })}
      description={t("invoices.fix.description", { number })}
      submitLabel={t("invoices.fix.confirm")}
      isSaving={isSaving}
      isDisabled={Boolean(draftId)}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      {invoice.lines.some(({ minutes }) => minutes) && (
        <p className="text-body-xs-regular text-tertiary">{t("invoices.fix.hours_hint")}</p>
      )}
      {draftId && <HasDraft workspaceSlug={workspaceSlug} draftId={draftId} />}
    </DialogForm>
  );
}

/** A sent invoice never changes, so this explains what happens instead and makes the new draft. */
export function FixDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <FixForm {...form} />
    </FormDialog>
  );
}
