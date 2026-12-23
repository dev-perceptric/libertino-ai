/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import {
  AddOutline,
  ArchiveOutline,
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  RestoreOutline,
} from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProjectTemplate } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
import { useProjectTemplates, useReloadProjectTemplates } from "@/hooks/use-project-templates";
import useSize from "@/hooks/use-window-size";
// services
import { ProjectTemplatesService } from "@/services/project-templates.service";
// local imports
import { NewProjectWizard } from "./new-project-wizard";
import { TemplateDialog } from "./template-dialog";

const templatesService = new ProjectTemplatesService();

/** Who made the starters. A name, so it's the same in every language. */
const STARTER_MAKER = "Libertino";
const PHONE_WIDTH = 768;

type TAction = "use" | "edit" | "delete";
type TOpened = { action: TAction; template: TProjectTemplate; run: number };

const factColumn = (
  key: string,
  content: string,
  getText: (template: TProjectTemplate) => string
): DataTableColumn<TProjectTemplate> => ({
  key,
  content,
  tdRender: (template) => (
    <span className="text-body-xs-regular whitespace-nowrap text-secondary tabular-nums">{getText(template)}</span>
  ),
});

/** Every template of the workspace, to use, change or put away. */
export function TemplateList(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // refs
  const rootRef = useRef<HTMLDivElement>(null);
  // states
  const [isArchived, setIsArchived] = useState(false);
  // What stays here while its dialog closes, so nothing goes blank on the way out
  const [opened, setOpened] = useState<TOpened | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { t } = useTranslation();
  const [width] = useSize();
  const { data: templates, error, mutate } = useProjectTemplates(workspaceSlug, isArchived);
  const reloadTemplates = useReloadProjectTemplates();
  // derived values
  const isPhone = (width ?? PHONE_WIDTH) < PHONE_WIDTH;

  const open = (action: TAction, template: TProjectTemplate): void => {
    setOpened((current) => ({ action, template, run: (current?.run ?? 0) + 1 }));
    setIsOpen(true);
  };
  const close = (): void => setIsOpen(false);

  /** The row goes away with its menu, so the keyboard goes on in the one that takes its place, or in the tabs. */
  const getNextFocus = (id: string): (() => HTMLElement | null | undefined) => {
    const position = templates?.findIndex((template) => template.id === id) ?? 0;
    return () => {
      const menus = rootRef.current?.querySelectorAll<HTMLElement>("tbody button") ?? [];
      return menus[Math.min(position, menus.length - 1)] ?? rootRef.current?.querySelector('[aria-selected="true"]');
    };
  };

  const handleArchive = async ({ id, name, archived }: TProjectTemplate): Promise<void> => {
    const findNext = getNextFocus(id);
    try {
      await templatesService.change(workspaceSlug, id, { archived: !archived });
      await reloadTemplates();
      keepFocus(findNext);
      setToast({
        type: "success",
        title: t(archived ? "project_templates.list.restored_toast" : "project_templates.list.archived_toast", {
          name,
        }),
      });
    } catch (archiveError) {
      showErrorToast(t("project_templates.list.failed"), archiveError, t("client_portal.common.try_again"));
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!opened) return;
    const findNext = getNextFocus(opened.template.id);
    setIsDeleting(true);
    try {
      await templatesService.remove(workspaceSlug, opened.template.id);
      close();
      setToast({
        type: "success",
        title: t("project_templates.list.deleted_toast", { name: opened.template.name }),
      });
      await reloadTemplates();
      keepFocus(findNext);
    } catch (deleteError) {
      showErrorToast(t("project_templates.list.failed"), deleteError, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  const getLength = ({ days }: TProjectTemplate): string =>
    days ? t("project_templates.count.days", { count: days }) : "";
  const getMaker = (template: TProjectTemplate): string =>
    template.is_starter ? STARTER_MAKER : (template.created_by ?? "");
  const getFacts = (template: TProjectTemplate): string =>
    [
      t(`project_templates.kind.${template.kind}`),
      t("project_templates.count.work_items", { count: template.counts.work_items }),
      getLength(template),
      getMaker(template),
    ]
      .filter(Boolean)
      .join(" · ");

  const columns: DataTableColumn<TProjectTemplate>[] = [
    {
      key: "name",
      content: t("project_templates.list.name"),
      tdRender: (template) => (
        <span className="flex min-w-0 flex-col gap-0.5 py-1 whitespace-normal">
          <span className="text-body-xs-medium wrap-anywhere text-primary">{template.name}</span>
          {template.description && (
            <span className="line-clamp-2 text-caption-md-regular wrap-anywhere text-tertiary">
              {template.description}
            </span>
          )}
          {isPhone && <span className="text-caption-md-regular text-secondary">{getFacts(template)}</span>}
        </span>
      ),
    },
    ...(isPhone
      ? []
      : [
          factColumn("kind", t("project_templates.list.kind"), ({ kind }) => t(`project_templates.kind.${kind}`)),
          factColumn("work_items", t("project_templates.list.work_items"), ({ counts }) => String(counts.work_items)),
          factColumn("length", t("project_templates.list.length"), getLength),
          factColumn("made_by", t("project_templates.list.made_by"), getMaker),
        ]),
    {
      key: "actions",
      content: "",
      padding: "trigger",
      tdRender: (template) =>
        // Archived ones can't be used, so for people who may not change them there's nothing to do
        !template.archived || template.can_edit ? (
          <div className="flex justify-end px-2">
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="sm"
                    aria-label={t("project_templates.list.menu", { name: template.name })}
                    icon={<Icon icon={MoreHorizontalOutline} />}
                  />
                }
              />
              <MenuContent side="bottom" align="end">
                {!template.archived && (
                  <MenuItem
                    icon={<Icon icon={AddOutline} />}
                    label={t("project_templates.list.use")}
                    onClick={() => open("use", template)}
                  />
                )}
                {template.can_edit && (
                  <>
                    <MenuItem
                      icon={<Icon icon={EditOutline} />}
                      label={t("common.actions.edit")}
                      onClick={() => open("edit", template)}
                    />
                    <MenuItem
                      icon={<Icon icon={template.archived ? RestoreOutline : ArchiveOutline} />}
                      label={t(template.archived ? "common.actions.restore" : "common.actions.archive")}
                      onClick={() => void handleArchive(template)}
                    />
                  </>
                )}
                {template.can_edit && !template.is_starter && (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      variant="danger"
                      icon={<Icon icon={DeleteOutline} />}
                      label={t("common.actions.delete")}
                      onClick={() => open("delete", template)}
                    />
                  </>
                )}
              </MenuContent>
            </Menu>
          </div>
        ) : null,
    },
  ];

  const getContent = () => {
    if (templates?.length)
      return <DataTable<TProjectTemplate> columns={columns} data={templates} keyExtractor={({ id }) => id} />;
    if (templates)
      return (
        <EmptyStateCompact
          assetKey="template"
          title={t(isArchived ? "project_templates.list.empty_archived" : "project_templates.list.empty")}
          description={t(
            isArchived
              ? "project_templates.list.empty_archived_description"
              : "project_templates.list.empty_description"
          )}
          rootClassName="rounded-lg border border-subtle bg-surface-1 py-10"
        />
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-4">
      <div className="self-start">
        <Tabs
          variant="contained"
          stretch="auto"
          value={isArchived ? "archived" : "in_use"}
          onValueChange={(value) => setIsArchived(value === "archived")}
        >
          <TabsList aria-label={t("project_templates.title")}>
            <Tab value="in_use" label={t("project_templates.list.in_use")} />
            <Tab value="archived" label={t("project_templates.list.archived")} />
          </TabsList>
        </Tabs>
      </div>
      {getContent()}
      {opened && (
        <>
          <NewProjectWizard
            key={`use-${opened.run}`}
            workspaceSlug={workspaceSlug}
            template={opened.template}
            isOpen={isOpen && opened.action === "use"}
            onClose={close}
          />
          <TemplateDialog
            key={`edit-${opened.run}`}
            workspaceSlug={workspaceSlug}
            template={opened.template}
            isOpen={isOpen && opened.action === "edit"}
            onClose={close}
            onSaved={() => {
              close();
              void reloadTemplates();
            }}
          />
          <ConfirmDialog
            isOpen={isOpen && opened.action === "delete"}
            handleClose={close}
            handleSubmit={handleDelete}
            isSubmitting={isDeleting}
            title={t("project_templates.list.delete_title", { name: opened.template.name })}
            content={t("project_templates.list.delete_description")}
            primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("common.actions.delete") }}
          />
        </>
      )}
    </div>
  );
}
