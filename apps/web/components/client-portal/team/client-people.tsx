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
import { copyUrlToClipboard, getFileURL, renderFormattedDate } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import useSize from "@/hooks/use-window-size";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

/** Tailwind's `md`. Below it the table would hide the switches, so each person gets a card. */
const WIDE_SCREEN = 768;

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
  const [screenWidth] = useSize();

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
            aria-label={t("aria_labels.common.more_actions")}
            icon={<Icon icon={MoreHorizontalOutline} />}
          />
        }
      />
      <MenuContent side="bottom" align="end">
        {!contact.invited_at && !contact.joined_at && (
          <>
            <MenuItem
              icon={<Icon icon={MailOutline} />}
              label={t("documents.people.invite")}
              onClick={() => void handleInvite(contact)}
            />
            <MenuSeparator />
          </>
        )}
        {contact.token && (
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
        <span className="flex min-w-40 items-center gap-2 text-body-xs-medium text-primary">
          <ContactAvatar contact={contact} />
          <span className="max-w-60 truncate">{contact.name || contact.email}</span>
        </span>
      ),
    },
    {
      key: "email",
      content: t("client_portal.people.email"),
      tdRender: (contact) => (
        <span className="block max-w-72 truncate text-body-xs-regular text-secondary">{contact.email}</span>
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
      {screenWidth < WIDE_SCREEN ? (
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2">
          {client.contacts.map((contact) => (
            <li key={contact.id} className="flex flex-col gap-3 p-3">
              <div className="flex items-start gap-2">
                <ContactAvatar contact={contact} />
                <div className="flex min-w-0 grow flex-col items-start gap-1">
                  <span className="max-w-full truncate text-body-xs-medium text-primary">
                    {contact.name || contact.email}
                  </span>
                  {contact.name && (
                    <span className="max-w-full truncate text-body-xs-regular text-secondary">{contact.email}</span>
                  )}
                  <ContactStatus contact={contact} />
                </div>
                {isAdmin && renderMenu(contact)}
              </div>
              {SWITCHES.map((field) => (
                <div key={field} className="flex items-center justify-between gap-2 pl-7">
                  <span className="text-body-xs-regular text-secondary">{t(`documents.people.${field}`)}</span>
                  {renderSwitch(contact, field)}
                </div>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <DataTable<TClientContact> columns={columns} data={client.contacts} keyExtractor={(contact) => contact.id} />
      )}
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
    </>
  );
}
