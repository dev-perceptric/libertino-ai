/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TRequestType } from "@plane/types";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { SettingsHeading } from "@/components/settings/heading";
// hooks
import { useProject } from "@/hooks/store/use-project";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { PortalListLoader, PortalLoadError } from "../portal/load-states";
import { showErrorToast } from "./helper";
import { RequestTypeModal } from "./request-type-modal";

const clientsService = new ClientsService();

/** What clients can ask for, each with its own questions. */
export const RequestTypes = observer(function RequestTypes(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selected, setSelected] = useState<TRequestType | undefined>();
  const [toDelete, setToDelete] = useState<TRequestType | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // store hooks
  const { getProjectById } = useProject();
  // plane hooks
  const { t } = useTranslation();
  const {
    data: requestTypes,
    error,
    mutate,
  } = useSWR(`REQUEST_TYPES_${workspaceSlug}`, () => clientsService.requestTypes(workspaceSlug));

  const openModal = (requestType?: TRequestType) => {
    setSelected(requestType);
    setIsModalOpen(true);
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    try {
      await clientsService.deleteRequestType(workspaceSlug, toDelete.id);
      setToDelete(undefined);
      void mutate();
    } catch (e) {
      showErrorToast(t("client_portal.request_types.not_deleted"), e, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  const columns: DataTableColumn<TRequestType>[] = [
    {
      key: "name",
      content: t("client_portal.request_types.name"),
      tdRender: (requestType) => (
        <button
          type="button"
          onClick={() => openModal(requestType)}
          className="block max-w-72 truncate text-left text-body-xs-medium text-primary hover:underline"
        >
          {requestType.name}
        </button>
      ),
    },
    {
      key: "questions",
      content: t("client_portal.request_types.questions"),
      tdRender: (requestType) => (
        <span className="text-body-xs-regular text-secondary">{requestType.questions.length}</span>
      ),
    },
    {
      key: "project",
      content: t("client_portal.request_types.project"),
      tdRender: (requestType) => (
        <span className="block max-w-60 truncate text-body-xs-regular text-secondary">
          {requestType.project_id
            ? (getProjectById(requestType.project_id)?.name ?? "…")
            : t("client_portal.request_types.any_project")}
        </span>
      ),
    },
    {
      key: "actions",
      content: "",
      padding: "trigger",
      tdRender: (requestType) => (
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
              <MenuItem
                icon={<Icon icon={EditOutline} />}
                label={t("common.actions.edit")}
                onClick={() => openModal(requestType)}
              />
              <MenuSeparator />
              <MenuItem
                variant="danger"
                icon={<Icon icon={DeleteOutline} />}
                label={t("common.actions.delete")}
                onClick={() => setToDelete(requestType)}
              />
            </MenuContent>
          </Menu>
        </div>
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      <RequestTypeModal
        key={selected?.id ?? "new"}
        workspaceSlug={workspaceSlug}
        requestType={selected}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSaved={() => {
          void mutate();
          setIsModalOpen(false);
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(toDelete)}
        handleClose={() => setToDelete(undefined)}
        handleSubmit={handleDelete}
        isSubmitting={isDeleting}
        title={t("client_portal.request_types.delete_title", { name: toDelete?.name ?? "" })}
        content={t("client_portal.request_types.delete_description")}
        primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("common.actions.delete") }}
      />
      <SettingsHeading
        variant="h5"
        title={t("client_portal.request_types.title")}
        description={t("client_portal.request_types.title_description")}
        control={
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("client_portal.request_types.add")}
            onClick={() => openModal()}
          />
        }
      />
      {requestTypes ? (
        requestTypes.length > 0 ? (
          <DataTable<TRequestType>
            columns={columns}
            data={requestTypes}
            keyExtractor={(requestType) => requestType.id}
          />
        ) : (
          <EmptyStateCompact
            assetKey="request-form"
            title={t("client_portal.request_types.empty_title")}
            description={t("client_portal.request_types.empty_description")}
            rootClassName="rounded-lg border border-subtle bg-surface-1 py-10"
          />
        )
      ) : error ? (
        <PortalLoadError onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      )}
    </section>
  );
});
