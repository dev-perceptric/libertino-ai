/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceEmail, TInvoiceProblem } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDates } from "@/components/project-overview/helper";
// hooks
import { invoiceService, useInvoiceAccess } from "@/hooks/use-invoices";
// local imports
import { MOST_ADDRESSES, readEmails } from "./emails";
import { DialogForm, FormDialog } from "./form-dialog";
import { useShowProblem } from "./helper";

type Props = { workspaceSlug: string; invoice: TInvoice; show: (invoice: TInvoice) => void };

function SomeoneElseForm({ workspaceSlug, invoice, show, onClose }: Props & { onClose: () => void }) {
  // states
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    const { emails, wrong } = readEmails(text);
    if (wrong) return setError(t("invoices.send.wrong_email", { email: wrong }));
    if (!emails.length) return setError(t("invoices.send.pick_someone"));
    if (emails.length > MOST_ADDRESSES) return setError(t("invoices.send.too_many"));
    setIsSaving(true);
    try {
      show(await invoiceService.sendEmails(workspaceSlug, invoice.id, { emails }));
      onClose();
    } catch (problem) {
      setError((problem as TInvoiceProblem | undefined)?.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("invoices.sent.someone_else_title")}
      submitLabel={t("invoices.send.action")}
      isSaving={isSaving}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="emails"
        inputMode="email"
        autoComplete="off"
        maxLength={1000}
        label={t("invoices.sent.email_address")}
        hint={t("invoices.send.other_hint")}
        value={text}
        error={error}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
      />
    </DialogForm>
  );
}

/** Who got it by email, and whether it left. */
export function SentEmails({ workspaceSlug, invoice, show }: Props) {
  // states
  const [isOpen, setIsOpen] = useState(false);
  const [isTrying, setIsTrying] = useState(false);
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const showProblem = useShowProblem();
  const { formatAgo } = useDates();
  const { t } = useTranslation();
  // derived values
  const { emails } = invoice;
  const failed = emails.filter(({ state }) => state === "failed");

  const tryAgain = async () => {
    setIsTrying(true);
    try {
      show(await invoiceService.sendEmails(workspaceSlug, invoice.id, { ids: failed.map(({ id }) => id) }));
    } catch (problem) {
      showProblem(problem);
    }
    setIsTrying(false);
  };

  const getState = ({ state, sent_at, problem }: TInvoiceEmail): string => {
    if (state === "failed") return problem;
    return sent_at ? `${t("invoices.sent.arrived")} · ${formatAgo(sent_at)}` : t("invoices.sent.waiting");
  };

  return (
    <section className="flex flex-col items-start gap-3">
      <h2 className="text-body-md-semibold text-primary">{t("invoices.sent.emails")}</h2>
      {emails.length > 0 ? (
        <ul className="flex w-full flex-col gap-2" aria-live="polite">
          {emails.map((email) => (
            <li key={email.id} className="flex min-w-0 flex-col text-body-xs-regular">
              <span className="break-words text-primary">
                {[email.name, email.name && email.email ? `(${email.email})` : email.email].filter(Boolean).join(" ")}
              </span>
              <span className={cn("break-words", email.state === "failed" ? "text-danger-primary" : "text-tertiary")}>
                {getState(email)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-xs-regular text-tertiary">{t("invoices.sent.by_hand")}</p>
      )}
      {seesAll && (
        <div className="flex flex-wrap gap-2">
          {failed.length > 0 && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("invoices.sent.try_again")}
              loading={isTrying}
              onClick={() => void tryAgain()}
            />
          )}
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("invoices.sent.someone_else")}
            onClick={() => setIsOpen(true)}
          />
        </div>
      )}
      <FormDialog isOpen={isOpen} onClose={() => setIsOpen(false)}>
        <SomeoneElseForm workspaceSlug={workspaceSlug} invoice={invoice} show={show} onClose={() => setIsOpen(false)} />
      </FormDialog>
    </section>
  );
}
