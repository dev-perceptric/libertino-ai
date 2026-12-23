/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { CopyOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoice } from "@plane/types";
import { copyUrlToClipboard } from "@plane/utils";
// hooks
import { invoiceService, useInvoiceAccess } from "@/hooks/use-invoices";
// local imports
import { useShowProblem } from "./helper";

type Props = { workspaceSlug: string; invoice: TInvoice; show: (invoice: TInvoice) => void };

/** The link that opens it without signing in. A new one stops the old one, for when it went to the wrong person. */
export function SentLink({ workspaceSlug, invoice, show }: Props) {
  const { link } = invoice;
  // states
  const [isAsking, setIsAsking] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const showProblem = useShowProblem();
  const { t } = useTranslation();
  if (!link) return null;

  const handleCopy = async () => {
    try {
      await copyUrlToClipboard(link);
      setToast({ type: "success", title: t("invoices.sent.copied") });
    } catch (problem) {
      showProblem(problem, t("something_went_wrong"));
    }
  };

  const handleNew = async () => {
    setIsBusy(true);
    try {
      show(await invoiceService.newLink(workspaceSlug, invoice.id));
      setToast({ type: "success", title: t("invoices.sent.new_link_done") });
      setIsAsking(false);
    } catch (problem) {
      showProblem(problem);
    }
    setIsBusy(false);
  };

  return (
    <section className="flex flex-col items-start gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-body-md-semibold text-primary">{t("invoices.sent.link")}</h2>
        <p className="text-body-xs-regular text-tertiary">{t("invoices.sent.link_hint")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={CopyOutline} />}
          label={t("invoices.sent.copy_link")}
          onClick={() => void handleCopy()}
        />
        {seesAll && (
          <Button
            variant="tertiary"
            size="md"
            stretch="auto"
            label={t("invoices.sent.new_link")}
            onClick={() => setIsAsking(true)}
          />
        )}
      </div>
      <ConfirmDialog
        isOpen={isAsking}
        variant="primary"
        title={t("invoices.sent.new_link_title")}
        content={t("invoices.sent.new_link_description")}
        primaryButtonText={{ loading: t("invoices.sent.new_link"), default: t("invoices.sent.new_link") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setIsAsking(false)}
        handleSubmit={handleNew}
      />
    </section>
  );
}
