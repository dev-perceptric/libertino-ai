/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Badge } from "@makeplane/propel/components/badge";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { DeleteOutline, LinkOutline, MailOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TClientContact } from "@plane/types";
import { copyUrlToClipboard, getFileURL, renderFormattedDate } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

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
  // plane hooks
  const { t } = useTranslation();

  const handleResend = async (contact: TClientContact) => {
    try {
      onChange(await clientsService.resendInvitation(workspaceSlug, client.id, contact.id));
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

  const columns: DataTableColumn<TClientContact>[] = [
    {
      key: "name",
      content: t("client_portal.people.person"),
      tdRender: (contact) => (
        <span className="flex min-w-40 items-center gap-2 text-body-xs-medium text-primary">
          <Avatar
            alt={contact.name || contact.email}
            fallback={(contact.name || contact.email)[0]?.toUpperCase()}
            src={getFileURL(contact.avatar_url ?? "")}
            size="xs"
          />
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
      tdRender: (contact) =>
        contact.joined_at ? (
          <Badge
            variant="success"
            size="sm"
            label={t("client_portal.people.joined", { date: renderFormattedDate(contact.joined_at) ?? "" })}
          />
        ) : (
          <Badge
            variant="neutral"
            size="sm"
            label={t("client_portal.people.invited", { date: renderFormattedDate(contact.invited_at) ?? "" })}
          />
        ),
    },
    ...(isAdmin
      ? [
          {
            key: "actions",
            content: "",
            padding: "trigger" as const,
            tdRender: (contact: TClientContact) => (
              <div className="flex justify-end px-2">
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
                    {contact.token && !client.archived_at && (
                      <>
                        <MenuItem
                          icon={<Icon icon={MailOutline} />}
                          label={t("client_portal.people.resend")}
                          onClick={() => void handleResend(contact)}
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
              </div>
            ),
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
        content={t("client_portal.people.remove_description")}
        primaryButtonText={{
          loading: t("client_portal.common.removing"),
          default: t("client_portal.people.remove"),
        }}
      />
      <DataTable<TClientContact> columns={columns} data={client.contacts} keyExtractor={(contact) => contact.id} />
    </>
  );
}
