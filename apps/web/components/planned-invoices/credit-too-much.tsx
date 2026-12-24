/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// components
import { CreditDialog } from "@/components/invoices/credit-dialog";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useInvoice } from "@/hooks/use-invoices";

type Props = {
  workspaceSlug: string;
  invoiceId: string;
  /** What's too much, above zero */
  amount: string;
  /** Says what it's for */
  label: string;
};

/** Gives back what was invoiced too much, on a draft credit note for the invoice it's on. */
export function CreditTooMuch({ workspaceSlug, invoiceId, amount, label }: Props) {
  // states
  const [isOpen, setIsOpen] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const { data: invoice, isLoading } = useInvoice(workspaceSlug, isOpen ? invoiceId : undefined);
  const { t } = useTranslation();

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        stretch="auto"
        label={t("planned_invoices.retainer.credit_it")}
        aria-label={label}
        loading={isOpen && isLoading}
        onClick={() => setIsOpen(true)}
      />
      {invoice && (
        <CreditDialog
          workspaceSlug={workspaceSlug}
          invoice={invoice}
          amount={amount}
          isOpen={isOpen}
          onMade={(id) => router.push(`/${workspaceSlug}/invoices/${id}/`)}
          onClose={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
