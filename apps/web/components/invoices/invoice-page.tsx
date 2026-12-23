/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useLocation } from "react-router";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  DeleteOutline,
  DownloadOutline,
  EditOutline,
  MoreHorizontalOutline,
  ReceiptOutline,
  UndoOutline,
} from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoice } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { invoiceService, useInvoice, useInvoiceAccess } from "@/hooks/use-invoices";
import { useReloadHistory } from "@/hooks/use-record-activity";
// local imports
import { CreditDialog } from "./credit-dialog";
import { DraftPage } from "./draft-page";
import { FixDialog } from "./fix-dialog";
import { usePdf, useShowProblem } from "./helper";
import { INVOICE_RECORD } from "./invoice-history";
import { getReviewPath, readReview } from "./review";
import { SendDialog } from "./send-dialog";
import { SentPage } from "./sent-page";
import { InvoiceStateBadge } from "./state-badge";
import { useDraft } from "./use-draft";

type TOpen = "send" | "delete" | "credit" | "fix";

type TViewProps = { workspaceSlug: string; invoice: TInvoice; show: (invoice: TInvoice) => void };

/** The name of an invoice: its number, or who it's for while it's a draft. */
const useInvoiceTitle = () => {
  const { t } = useTranslation();
  return ({ number, kind, client_name }: TInvoice): string => {
    if (number) return number;
    return t(kind === "invoice" ? "invoices.draft_for" : "invoices.credit_draft_for", { client: client_name });
  };
};

function InvoiceView({ workspaceSlug, invoice, show: showInvoice }: TViewProps) {
  // states
  const [open, setOpen] = useState<TOpen | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // router
  const router = useAppRouter();
  const { hash } = useLocation();
  // hooks
  const reloadHistory = useReloadHistory(workspaceSlug, INVOICE_RECORD, invoice.id);
  const show = (data: TInvoice) => {
    showInvoice(data);
    void reloadHistory();
  };
  const draft = useDraft(workspaceSlug, invoice, show);
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const showProblem = useShowProblem();
  const getTitle = useInvoiceTitle();
  const { t } = useTranslation();
  // derived values
  const { state, can_edit, can_send } = invoice;
  const title = getTitle(invoice);
  const isSent = Boolean(invoice.sent_at);
  const isDraft = state === "draft";
  // The two drafts of a fix are sent from the new invoice
  const canSend = isDraft && can_send && !(invoice.kind === "credit_note" && invoice.goes_with);
  const canCredit = isSent && seesAll && invoice.kind === "invoice" && state !== "credited";
  // A fix credits all of it, so nothing can be credited yet
  const canFix = canCredit && !invoice.credit_notes.some((note) => note.state !== "draft");
  const pdf = usePdf(() => invoiceService.pdf(workspaceSlug, invoice.id), title);
  const review = readReview(hash);
  const position = review.indexOf(invoice.id);
  const isReview = position >= 0;
  const listPath = `/${workspaceSlug}/invoices/`;

  const goOn = () => {
    if (position + 1 < review.length) router.push(getReviewPath(workspaceSlug, review, position + 1));
    else {
      setToast({ type: "success", title: t("invoices.review.done") });
      router.push(listPath);
    }
  };

  const handleSent = () => {
    setOpen(undefined);
    if (isReview) goOn();
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await invoiceService.remove(workspaceSlug, invoice.id);
      if (isReview) goOn();
      else router.push(listPath);
    } catch (problem) {
      showProblem(problem);
      setIsDeleting(false);
    }
  };

  const openDraft = (invoiceId: string) => {
    setOpen(undefined);
    router.push(`/${workspaceSlug}/invoices/${invoiceId}/`);
  };

  const pdfLabel = t(isSent ? "invoices.pdf.download" : "invoices.pdf.preview");

  return (
    <>
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("invoices.title")}
                      href={listPath}
                      icon={<ReceiptOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                <Breadcrumbs.Item component={<BreadcrumbLink label={title} isLast />} />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {isReview && (
                <>
                  <span className="text-body-xs-regular whitespace-nowrap text-tertiary tabular-nums max-sm:hidden">
                    {t("invoices.review.position", { position: position + 1, total: review.length })}
                  </span>
                  {!isSent && (
                    <Button
                      variant="tertiary"
                      size="md"
                      stretch="auto"
                      label={t("invoices.review.skip")}
                      onClick={goOn}
                    />
                  )}
                </>
              )}
              <span className="max-sm:hidden">
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={DownloadOutline} />}
                  label={pdfLabel}
                  loading={pdf.isLoading}
                  onClick={() => void pdf.download()}
                />
              </span>
              {canSend && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t(isReview ? "invoices.review.send" : "invoices.send.action")}
                  onClick={() => setOpen("send")}
                />
              )}
              <Menu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="ghost"
                      size="md"
                      aria-label={t("aria_labels.common.more_actions")}
                      icon={<Icon icon={MoreHorizontalOutline} />}
                    />
                  }
                />
                <MenuContent side="bottom" align="end">
                  <MenuItem
                    icon={<Icon icon={DownloadOutline} />}
                    label={pdfLabel}
                    onClick={() => void pdf.download()}
                  />
                  {canFix && (
                    <MenuItem
                      icon={<Icon icon={EditOutline} />}
                      label={t("invoices.fix.action")}
                      onClick={() => setOpen("fix")}
                    />
                  )}
                  {canCredit && (
                    <MenuItem
                      icon={<Icon icon={UndoOutline} />}
                      label={t("invoices.credit.action")}
                      onClick={() => setOpen("credit")}
                    />
                  )}
                  {isDraft && can_edit && (
                    <MenuItem
                      variant="danger"
                      icon={<Icon icon={DeleteOutline} />}
                      label={t("invoices.edit.delete")}
                      onClick={() => setOpen("delete")}
                    />
                  )}
                </MenuContent>
              </Menu>
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-4 px-page-x py-6">
          {isReview && (
            <p className="text-body-xs-regular text-tertiary sm:hidden">
              {t("invoices.review.position", { position: position + 1, total: review.length })}
            </p>
          )}
          {isSent ? (
            <SentPage workspaceSlug={workspaceSlug} invoice={invoice} show={show} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="min-w-0 text-h4-semibold break-words text-primary">{title}</h1>
                <InvoiceStateBadge invoice={invoice} />
              </div>
              <DraftPage draft={draft} />
            </>
          )}
        </div>
      </ContentWrapper>
      <SendDialog
        workspaceSlug={workspaceSlug}
        invoice={invoice}
        show={show}
        isOpen={open === "send"}
        onSent={handleSent}
        onClose={() => setOpen(undefined)}
      />
      <CreditDialog
        workspaceSlug={workspaceSlug}
        invoice={invoice}
        isOpen={open === "credit"}
        onMade={openDraft}
        onClose={() => setOpen(undefined)}
      />
      <FixDialog
        workspaceSlug={workspaceSlug}
        invoice={invoice}
        isOpen={open === "fix"}
        onMade={openDraft}
        onClose={() => setOpen(undefined)}
      />
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("invoices.edit.delete_title")}
        content={
          invoice.goes_with
            ? t("invoices.edit.delete_fix", { number: (invoice.replaces ?? invoice.credits)?.number ?? "" })
            : t("invoices.edit.delete_description")
        }
        primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("invoices.edit.delete") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleDelete}
      />
    </>
  );
}

/** One invoice or credit note: a draft to work on, or what was sent. */
export const InvoicePage = observer(function InvoicePage(props: { workspaceSlug: string; invoiceId: string }) {
  const { workspaceSlug, invoiceId } = props;
  // router
  const router = useAppRouter();
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { canView } = useInvoiceAccess(workspaceSlug);
  const { data: invoice, error, mutate, show, isMissing } = useInvoice(workspaceSlug, invoiceId);
  const getTitle = useInvoiceTitle();
  const { t } = useTranslation();
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const renderWaiting = () => {
    if (isMissing)
      return (
        <EmptyStateCompact
          assetKey="estimate"
          title={t("invoices.list.missing_title")}
          description={t("invoices.list.missing_description")}
          actions={[
            {
              label: t("invoices.list.missing_action"),
              variant: "secondary",
              onClick: () => router.push(`/${workspaceSlug}/invoices/`),
            },
          ]}
          rootClassName="py-10"
        />
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={invoice ? `${getTitle(invoice)} - ${t("invoices.title")}` : t("invoices.title")} />
      {invoice && !isMissing ? (
        <InvoiceView workspaceSlug={workspaceSlug} invoice={invoice} show={show} />
      ) : (
        <>
          <AppHeader
            header={
              <Header>
                <Header.LeftItem>
                  <Breadcrumbs>
                    <Breadcrumbs.Item
                      component={
                        <BreadcrumbLink
                          label={t("invoices.title")}
                          href={`/${workspaceSlug}/invoices/`}
                          icon={<ReceiptOutline className="size-4 text-tertiary" />}
                          isLast
                        />
                      }
                    />
                  </Breadcrumbs>
                </Header.LeftItem>
              </Header>
            }
          />
          <ContentWrapper>
            <div className="px-page-x py-6">{renderWaiting()}</div>
          </ContentWrapper>
        </>
      )}
    </>
  );
});
