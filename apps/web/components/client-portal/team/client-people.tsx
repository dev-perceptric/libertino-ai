/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { Switch } from "@makeplane/propel/components/switch";
import { DeleteOutline, LinkOutline, MailOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TClientContact, TClientContactSwitch } from "@plane/types";
import { cn, copyUrlToClipboard, getFileURL, renderFormattedDate } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import { useElementWidth } from "@/hooks/use-element-width";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

/** The table fits in this width in every language. With less it would hide the switches, so each person gets a card. */
const TABLE_WIDTH = 850;

const SWITCHES: TClientContactSwitch[] = ["can_approve", "handles_invoices"];

type TSwitchChange = { contactId: string; field: TClientContactSwitch; value: boolean };

function ContactAvatar(props: { contact: TClientContact }) {
  const { contact } = props;

  return (
    <Avatar
      alt={contact.name || contact.email}
      fallback={(contact.name || contact.email)[0]?.toUpperCase()}
      src={getFileURL(contact.avatar_url ?? "")}
      size="xs"
    />
  );
}

function ContactName(props: { contact: TClientContact; className?: string }) {
  const { contact, className } = props;

  return (
    <span className={cn("flex min-w-0 flex-col", className)}>
      <span className="truncate text-body-xs-medium text-primary" title={contact.name || contact.email}>
        {contact.name || contact.email}
      </span>
      {contact.name && (
        <span className="truncate text-body-xs-regular text-secondary" title={contact.email}>
          {contact.email}
        </span>
      )}
    </span>
  );
}

function ContactStatus(props: { contact: TClientContact }) {
  const { contact } = props;
  // plane hooks
  const { t } = useTranslation();

  if (contact.joined_at)
    return (
      <Badge
        variant="success"
        size="sm"
        label={t("client_portal.people.joined", { date: renderFormattedDate(contact.joined_at) ?? "" })}
      />
    );
  if (contact.invited_at)
    return (
      <Badge
        variant="neutral"
        size="sm"
        label={t("client_portal.people.invited", { date: renderFormattedDate(contact.invited_at) ?? "" })}
      />
    );
  return <Badge variant="neutral" size="sm" label={t("documents.people.not_invited")} />;
}

type Props = {
  workspaceSlug: string;
  client: TClientCompany;
  isAdmin: boolean;
  onChange: (client: TClientCompany) => void;
};

export function ClientPeople(props: Props) {
  const { workspaceSlug, client, isAdmin, onChange } = props;
  // states
  const [toRemove, setToRemove] = useState<TClientContact | undefined>();
  const [isRemoving, setIsRemoving] = useState(false);
  // What's being saved shows right away, and goes back if saving fails
  const [saving, setSaving] = useState<TSwitchChange[]>([]);
  // hooks
  const { t } = useTranslation();
  const { ref, width = 0 } = useElementWidth();

  // derived values
  const canSomeoneApprove = client.contacts.some((contact) => contact.invited_at && contact.can_approve);
  const isPortalInUse = client.contacts.some((contact) => contact.invited_at);

  const handleSwitch = async (change: TSwitchChange) => {
    setSaving((current) => [...current, change]);
    try {
      onChange(
        await clientsService.updateContact(workspaceSlug, client.id, change.contactId, { [change.field]: change.value })
      );
    } catch (error) {
      showErrorToast(t("documents.people.not_changed"), error, t("client_portal.common.try_again"));
    } finally {
      setSaving((current) => current.filter((row) => row !== change));
    }
  };

  const handleInvite = async (contact: TClientContact) => {
    try {
      onChange(await clientsService.inviteContact(workspaceSlug, client.id, contact.id));
      setToast({
        type: "success",
        title: t("client_portal.people.invited_toast"),
        message: t("client_portal.people.invited_toast_message", { email: contact.email }),
      });
    } catch (error) {
      showErrorToast(t("client_portal.people.not_invited"), error, t("client_portal.common.try_again"));
    }
  };

  const handleCopyLink = async (contact: TClientContact) => {
    await copyUrlToClipboard(`/portal/${workspaceSlug}/join/?token=${contact.token}`);
    setToast({
      type: "success",
      title: t("client_portal.people.link_copied"),
      message: t("client_portal.people.link_copied_message", { email: contact.email }),
    });
  };

  const handleRemove = async () => {
    if (!toRemove) return;
    setIsRemoving(true);
    try {
      onChange(await clientsService.removeContact(workspaceSlug, client.id, toRemove.id));
      setToRemove(undefined);
    } catch (error) {
      showErrorToast(t("client_portal.people.not_removed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsRemoving(false);
    }
  };

  const renderSwitch = (contact: TClientContact, field: TClientContactSwitch) => {
    const change = saving.find((row) => row.contactId === contact.id && row.field === field);
    const isOn = change?.value ?? contact[field];
    if (!isAdmin)
      return <span className="text-body-xs-regular text-secondary">{isOn ? t("common.yes") : t("common.no")}</span>;
    return (
      <Switch
        size="sm"
        aria-label={`${t(`documents.people.${field}`)}: ${contact.name || contact.email}`}
        checked={isOn}
        // Not `disabled`, which would take the keyboard away from it
        readOnly={Boolean(change)}
        onCheckedChange={(value) => void handleSwitch({ contactId: contact.id, field, value })}
      />
    );
  };

  const renderMenu = (contact: TClientContact) => (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="sm"
            aria-label={`${t("aria_labels.common.more_actions")}: ${contact.name || contact.email}`}
            icon={<Icon icon={MoreHorizontalOutline} />}
          />
        }
      />
      <MenuContent side="bottom" align="end">
        {!contact.invited_at && !contact.joined_at && !client.archived_at && (
          <>
            <MenuItem
              icon={<Icon icon={MailOutline} />}
              label={t("documents.people.invite")}
              onClick={() => void handleInvite(contact)}
            />
            <MenuSeparator />
          </>
        )}
        {contact.token && !client.archived_at && (
          <>
            <MenuItem
              icon={<Icon icon={MailOutline} />}
              label={t("client_portal.people.resend")}
              onClick={() => void handleInvite(contact)}
            />
            <MenuItem
              icon={<Icon icon={LinkOutline} />}
              label={t("client_portal.people.copy_link")}
              onClick={() => void handleCopyLink(contact)}
            />
            <MenuSeparator />
          </>
        )}
        <MenuItem
          variant="danger"
          icon={<Icon icon={DeleteOutline} />}
          label={t("client_portal.people.remove")}
          onClick={() => setToRemove(contact)}
        />
      </MenuContent>
    </Menu>
  );

  const columns: DataTableColumn<TClientContact>[] = [
    {
      key: "name",
      content: t("client_portal.people.person"),
      tdRender: (contact) => (
        <span className="flex min-w-40 items-center gap-2 py-1">
          <ContactAvatar contact={contact} />
          <ContactName contact={contact} className="max-w-56" />
        </span>
      ),
    },
    {
      key: "status",
      content: t("client_portal.item.status"),
      tdRender: (contact) => <ContactStatus contact={contact} />,
    },
    ...SWITCHES.map((field) => ({
      key: field,
      content: t(`documents.people.${field}`),
      tdRender: (contact: TClientContact) => renderSwitch(contact, field),
    })),
    ...(isAdmin
      ? [
          {
            key: "actions",
            content: "",
            padding: "trigger" as const,
            tdRender: (contact: TClientContact) => <div className="flex justify-end px-2">{renderMenu(contact)}</div>,
          },
        ]
      : []),
  ];

  // Only a switch has something to press
  const SwitchLine = isAdmin ? "label" : "div";

  return (
    <>
      <ConfirmDialog
        isOpen={Boolean(toRemove)}
        handleClose={() => setToRemove(undefined)}
        handleSubmit={handleRemove}
        isSubmitting={isRemoving}
        title={t("client_portal.people.remove_title", { name: toRemove?.name || toRemove?.email || "" })}
        content={
          toRemove && !toRemove.invited_at
            ? t("documents.people.remove_saved_description")
            : t("client_portal.people.remove_description")
        }
        primaryButtonText={{
          loading: t("client_portal.common.removing"),
          default: t("client_portal.people.remove"),
        }}
      />
      {/* Above the list, which can be long */}
      {isPortalInUse && !canSomeoneApprove && (
        <Banner
          placement="inline"
          variant="warning"
          title={t("documents.people.nobody_approves", { company: client.name })}
          description={
            isAdmin ? t("documents.people.nobody_approves_admin") : t("documents.people.nobody_approves_member")
          }
        />
      )}
      <div ref={ref} className="@container w-full">
        {width >= TABLE_WIDTH ? (
          <DataTable<TClientContact> columns={columns} data={client.contacts} keyExtractor={(contact) => contact.id} />
        ) : (
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2">
            {client.contacts.map((contact) => (
              <li key={contact.id} className="flex flex-col gap-1 p-3">
                <div className="flex items-start gap-2">
                  <ContactAvatar contact={contact} />
                  <div className="flex min-w-0 grow flex-col items-start gap-1">
                    <ContactName contact={contact} className="max-w-full" />
                    <ContactStatus contact={contact} />
                  </div>
                  {isAdmin && renderMenu(contact)}
                </div>
                <div className="flex flex-col pl-7 @lg:flex-row @lg:gap-8">
                  {SWITCHES.map((field) => (
                    // The whole line works, a switch alone is too small for a finger
                    <SwitchLine
                      key={field}
                      className="flex min-h-11 items-center justify-between gap-3 text-body-xs-regular text-secondary @lg:justify-start"
                    >
                      {t(`documents.people.${field}`)}
                      {renderSwitch(contact, field)}
                    </SwitchLine>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
