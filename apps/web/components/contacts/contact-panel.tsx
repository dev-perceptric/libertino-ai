/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CloseOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TContact } from "@plane/types";
// components
import { useDealNames, useValueTexts } from "@/components/deals/helper";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useReloadContacts } from "@/hooks/use-contacts";
import { useCanSeeDeals, useDealStages, useDeals } from "@/hooks/use-deals";
import { useReader } from "@/hooks/use-team";
// services
import { ContactService } from "@/services/contact.service";
// local imports
import { ContactDialog } from "./contact-dialog";
import { PORTAL_TEXTS } from "./helper";
import { RemovePersonDialog } from "./remove-person-dialog";

const contactService = new ContactService();

const MOST_DEALS = 50;

type TOpen = "edit" | "delete" | "forget";

function Fact(props: { label: string; children: ReactNode }) {
  const { label, children } = props;
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption-md-medium text-tertiary">{label}</dt>
      <dd className="text-body-sm-regular break-words whitespace-pre-wrap text-primary">{children}</dd>
    </div>
  );
}

const ContactDeals = observer(function ContactDeals(props: { workspaceSlug: string; contactId: string }) {
  const { workspaceSlug, contactId } = props;
  // hooks
  const { data } = useDeals(workspaceSlug, { state: "all", contact: contactId }, undefined, MOST_DEALS);
  const { data: stages } = useDealStages(workspaceSlug);
  const names = useDealNames();
  const values = useValueTexts();
  const { t } = useTranslation();

  if (!data?.results.length) return null;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-body-sm-semibold text-primary">{t("contacts.panel.deals")}</h3>
      <ul className="flex flex-col divide-y divide-subtle">
        {data.results.map((deal) => {
          const stage = stages?.stages.find(({ id }) => id === deal.stage_id);
          return (
            <li key={deal.id} className="flex flex-col py-2">
              <Link
                href={`/${workspaceSlug}/deals/${deal.id}/`}
                className="self-start text-body-sm-medium break-words text-primary hover:underline"
              >
                {deal.name}
              </Link>
              <span className="text-body-xs-regular text-tertiary">
                {[stage && names.stage(stage), values.short(deal)].filter(Boolean).join(" · ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
});

type Props = {
  workspaceSlug: string;
  contact: TContact;
  isOpen: boolean;
  onChange: (contact: TContact | undefined) => void;
  onClose: () => void;
};

/** Everything about one person, and what can be done for them. */
export const ContactPanel = observer(function ContactPanel(props: Props) {
  const { workspaceSlug, contact, isOpen, onChange, onClose } = props;
  // states
  const [open, setOpen] = useState<TOpen>();
  const [busy, setBusy] = useState<"invite" | "export" | "delete">();
  // store hooks
  const { isAdmin } = useReader(workspaceSlug);
  const canSeeDeals = useCanSeeDeals(workspaceSlug);
  // hooks
  const reload = useReloadContacts();
  const { t } = useTranslation();
  // derived values
  const name = contact.name || contact.email;
  const close = (): void => setOpen(undefined);
  const { company } = contact;

  const attempt = async (what: "invite" | "export" | "delete", title: string, request: () => Promise<void>) => {
    setBusy(what);
    try {
      await request();
    } catch (error) {
      showTimeError(title, error, t("client_portal.common.try_again"));
    }
    setBusy(undefined);
  };

  const handleInvite = (): Promise<void> =>
    attempt("invite", t("client_portal.people.not_invited"), async () => {
      onChange(await contactService.invite(workspaceSlug, contact.id));
      void reload();
      setToast({
        type: "success",
        title: t("client_portal.people.invited_toast"),
        message: t("client_portal.people.invited_toast_message", { email: contact.email }),
      });
    });

  const handleExport = (): Promise<void> =>
    attempt("export", t("contacts.panel.not_exported"), async () => {
      const url = URL.createObjectURL(await contactService.exportData(workspaceSlug, contact.id));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${contact.email}.json`;
      link.click();
      URL.revokeObjectURL(url);
    });

  const handleDelete = (): Promise<void> =>
    attempt("delete", t("contacts.delete.failed"), async () => {
      await contactService.remove(workspaceSlug, contact.id);
      close();
      onChange(undefined);
      void reload();
    });

  return (
    <>
      <Drawer
        open={isOpen}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        swipeDirection="right"
      >
        <DrawerPanel variant="overlay" side="end" size="md" backdrop>
          <DrawerHeader>
            <DrawerHeaderContent>
              <DrawerTitle>{name}</DrawerTitle>
            </DrawerHeaderContent>
            <DrawerHeaderActions>
              <DrawerClose
                render={
                  <IconButton
                    variant="ghost"
                    size="md"
                    aria-label={t("close")}
                    icon={<Icon icon={CloseOutline} />}
                  />
                }
              />
            </DrawerHeaderActions>
          </DrawerHeader>
          <DrawerBody tabIndex={0}>
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={contact.portal === "joined" ? "success" : "neutral"}
                  size="sm"
                  label={t(PORTAL_TEXTS[contact.portal])}
                />
                {contact.can_invite && contact.portal !== "joined" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    stretch="auto"
                    label={t(contact.portal === "none" ? "contacts.panel.invite" : "client_portal.people.resend")}
                    loading={busy === "invite"}
                    onClick={() => void handleInvite()}
                  />
                )}
                {contact.can_edit && (
                  <Button
                    variant="secondary"
                    size="sm"
                    stretch="auto"
                    label={t("contacts.panel.edit")}
                    onClick={() => setOpen("edit")}
                  />
                )}
              </div>
              <dl className="flex flex-col gap-4">
                <Fact label={t("contacts.fields.email")}>
                  <a href={`mailto:${contact.email}`} className="hover:underline">
                    {contact.email}
                  </a>
                </Fact>
                {contact.phone && (
                  <Fact label={t("contacts.fields.phone")}>
                    <a href={`tel:${contact.phone}`} className="hover:underline">
                      {contact.phone}
                    </a>
                  </Fact>
                )}
                <Fact label={t("contacts.fields.company")}>
                  {company ? (
                    <Link href={`/${workspaceSlug}/clients/${company.id}/`} className="hover:underline">
                      {company.name}
                    </Link>
                  ) : (
                    t("contacts.stages.none")
                  )}
                </Fact>
                {contact.job_title && <Fact label={t("contacts.fields.job_title")}>{contact.job_title}</Fact>}
                {contact.note && <Fact label={t("contacts.fields.note")}>{contact.note}</Fact>}
              </dl>
              {canSeeDeals && <ContactDeals workspaceSlug={workspaceSlug} contactId={contact.id} />}
              {isAdmin && (
                <section className="flex flex-col items-start gap-2 border-t border-subtle pt-5">
                  <h3 className="text-body-sm-semibold text-primary">{t("contacts.panel.data")}</h3>
                  <p className="text-body-xs-regular text-secondary">{t("contacts.panel.data_text")}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      stretch="auto"
                      label={t("contacts.panel.export")}
                      loading={busy === "export"}
                      onClick={() => void handleExport()}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      stretch="auto"
                      label={t("contacts.delete.action")}
                      onClick={() => setOpen("delete")}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      stretch="auto"
                      label={t("contacts.remove_person.open")}
                      onClick={() => setOpen("forget")}
                    />
                  </div>
                </section>
              )}
            </div>
          </DrawerBody>
        </DrawerPanel>
      </Drawer>
      <ContactDialog
        workspaceSlug={workspaceSlug}
        contact={contact}
        isOpen={open === "edit"}
        onSaved={onChange}
        onClose={close}
      />
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("contacts.delete.title", { name })}
        content={t("contacts.delete.text")}
        primaryButtonText={{ loading: t("contacts.delete.action"), default: t("contacts.delete.action") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={busy === "delete"}
        handleClose={close}
        handleSubmit={handleDelete}
      />
      <RemovePersonDialog
        workspaceSlug={workspaceSlug}
        contact={contact}
        isOpen={open === "forget"}
        onRemoved={() => {
          close();
          onChange(undefined);
        }}
        onClose={close}
      />
    </>
  );
});
