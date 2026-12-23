/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { isEqual, pick } from "lodash-es";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Dialog, DialogContent } from "@makeplane/propel/components/dialog";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@makeplane/propel/components/popover";
import { TickOutline, MoreHorizontalOutline, ViewsOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPlanView, TPlanViewSettings } from "@plane/types";
// hooks
import { usePlanViews } from "@/hooks/use-planning";
// services
import { PlanningService } from "@/services/planning.service";
// local imports
import { PlanForm } from "./hand-over-dialog";
import type { TPlanChange } from "./use-plan-change";

const planningService = new PlanningService();

const NAME_LENGTH = 100;
const PARTS = ["by", "span", "sort", "person_ids", "project_ids", "client_ids"] as const;

/** Without the day it starts on, so a view always opens where you are. */
const toSettings = (view: TPlanViewSettings): TPlanViewSettings => pick(view, PARTS);

type Props = {
  workspaceSlug: string;
  view: TPlanViewSettings;
  changes: TPlanChange;
  onOpen: (settings: TPlanViewSettings) => void;
};

type TNaming = { view: TPlanView | null };

function NameForm(props: { view: TPlanView | null; onSave: (name: string) => Promise<boolean>; onClose: () => void }) {
  const { view, onSave, onClose } = props;
  // states
  const [name, setName] = useState(view?.name ?? "");
  const [error, setError] = useState<string | undefined>();
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    if (name.trim()) return onSave(name.trim());
    setError(t("planning.views.name_required"));
    return false;
  };

  return (
    <PlanForm
      title={t(view ? "planning.views.rename" : "planning.views.save")}
      action={t("client_portal.common.save")}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <InputField
        size="lg"
        orientation="vertical"
        name="name"
        autoComplete="off"
        label={t("planning.views.name")}
        placeholder={t("planning.views.name_example")}
        maxLength={NAME_LENGTH}
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
    </PlanForm>
  );
}

/** The reader's own ways to look at the plan, with their filters. */
export function ViewsMenu(props: Props) {
  const { workspaceSlug, view, changes, onOpen } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  const [naming, setNaming] = useState<TNaming | null>(null);
  const [deleting, setDeleting] = useState<TPlanView | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { data: views, mutate } = usePlanViews(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const settings = toSettings(view);
  const isCurrent = (saved: TPlanView) => isEqual(toSettings(saved.settings), settings);

  const handleSave = async (name: string) => {
    const renamed = naming?.view;
    try {
      const saved = renamed
        ? await planningService.updateView(workspaceSlug, renamed.id, { name })
        : await planningService.addView(workspaceSlug, { name, settings });
      await mutate(saved, { revalidate: false });
      setToast({ type: "success", title: t("planning.views.saved") });
      return true;
    } catch (error) {
      changes.fail(error);
      return false;
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    try {
      await mutate(await planningService.deleteView(workspaceSlug, deleting.id), { revalidate: false });
      setToast({ type: "success", title: t("planning.views.deleted") });
      setDeleting(null);
    } catch (error) {
      changes.fail(error);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              icon={<Icon icon={ViewsOutline} />}
              label={t("planning.views.title")}
            />
          }
        />
        <PopoverContent align="end" aria-label={t("planning.views.title")}>
          <div className="flex min-w-64 flex-col gap-3">
            {views?.length ? (
              <ul className="-mx-2 flex max-h-72 flex-col overflow-y-auto">
                {views.map((saved) => (
                  <li key={saved.id} className="flex items-center gap-1 rounded-md hover:bg-layer-1">
                    <button
                      type="button"
                      aria-current={isCurrent(saved) || undefined}
                      className="flex min-w-0 grow items-center gap-2 rounded-md px-2 py-1.5 text-left text-body-xs-regular text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset"
                      onClick={() => {
                        onOpen(saved.settings);
                        setIsOpen(false);
                      }}
                    >
                      <span className="grow truncate">{saved.name}</span>
                      {isCurrent(saved) && <TickOutline className="size-4 shrink-0 text-accent-primary" />}
                    </button>
                    <Menu>
                      <MenuTrigger
                        render={
                          <IconButton
                            variant="ghost"
                            size="sm"
                            aria-label={t("planning.views.more", { name: saved.name })}
                            icon={<Icon icon={MoreHorizontalOutline} />}
                          />
                        }
                      />
                      <MenuContent align="end">
                        <MenuItem label={t("planning.views.rename")} onClick={() => setNaming({ view: saved })} />
                        <MenuItem
                          variant="danger"
                          label={t("planning.views.delete")}
                          onClick={() => setDeleting(saved)}
                        />
                      </MenuContent>
                    </Menu>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-xs-regular text-secondary">{t("planning.views.empty")}</p>
            )}
            <Button
              variant="secondary"
              size="md"
              stretch="full"
              label={t("planning.views.save")}
              onClick={() => {
                setIsOpen(false);
                setNaming({ view: null });
              }}
            />
          </div>
        </PopoverContent>
      </Popover>
      <Dialog open={Boolean(naming)} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent size="xs">
          {naming && <NameForm view={naming.view} onSave={handleSave} onClose={() => setNaming(null)} />}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        isOpen={Boolean(deleting)}
        title={t("planning.views.delete_title", { name: deleting?.name ?? "" })}
        content={t("planning.views.delete_about")}
        primaryButtonText={{ loading: t("planning.views.delete"), default: t("planning.views.delete") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setDeleting(null)}
        handleSubmit={handleDelete}
      />
    </>
  );
}
