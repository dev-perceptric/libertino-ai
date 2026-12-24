/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { isEqual } from "lodash-es";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { Icon } from "@makeplane/propel/components/icon";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuGroup, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { ChevronDownOutline, DeleteOutline, EditOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TDealView, TDealViewPayload } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useDealViews } from "@/hooks/use-deals";
import { useReader } from "@/hooks/use-team";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";
// local imports
import type { TDealsShown } from "./use-deals-address";
import { cleanFilters } from "./use-deals-address";

const dealService = new DealService();

const MAX_NAME = 80;

type TPart = Pick<TDealViewPayload, "layout" | "filters" | "sort">;

const getPart = ({ layout, filters, sort }: TDealsShown): TPart => ({ layout, filters, sort: sort ?? "" });
const getSavedPart = ({ layout, filters, sort }: TDealView): TPart => ({
  layout,
  filters: cleanFilters(filters),
  sort,
});

type TFormProps = {
  workspaceSlug: string;
  /** Without one, it's a new view */
  view?: TDealView;
  part: TPart;
  canShare: boolean;
  onSaved: (view: TDealView) => void;
  onClose: () => void;
};

function ViewForm(props: TFormProps) {
  const { workspaceSlug, view, part, canShare, onSaved, onClose } = props;
  // states
  const [name, setName] = useState(view?.name ?? "");
  const [isShared, setIsShared] = useState(view?.is_shared ?? false);
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!name.trim()) {
      setError(t("deals.views.name_required"));
      return;
    }
    setIsSaving(true);
    const data = { name: name.trim(), ...(canShare ? { is_shared: isShared } : {}) };
    try {
      onSaved(
        view
          ? await dealService.updateView(workspaceSlug, view.id, data)
          : await dealService.addView(workspaceSlug, { is_shared: false, ...part, ...data })
      );
      onClose();
    } catch (saveError) {
      const { field, error: message } = saveError as TAnswerError;
      if (field === "name" && message) setError(message);
      else showTimeError(t("deals.views.failed"), saveError, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(view ? "deals.views.edit" : "deals.views.save")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              label={t("deals.views.name")}
              placeholder={t("deals.views.name_placeholder")}
              maxLength={MAX_NAME}
              value={name}
              error={error}
              onChange={(e) => {
                setName(e.target.value);
                setError(undefined);
              }}
            />
            {canShare && (
              <CheckboxField
                size="lg"
                label={t("deals.views.share")}
                checked={isShared}
                onCheckedChange={setIsShared}
              />
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
}

type Props = { workspaceSlug: string; shown: TDealsShown; onShow: (change: Partial<TDealsShown>) => void };

/** Saved ways to look at the deals: the reader's own, and the ones that an admin shares. */
export const DealViews = observer(function DealViews(props: Props) {
  const { workspaceSlug, shown, onShow } = props;
  // states
  const [open, setOpen] = useState<"new" | "edit" | "delete" | undefined>();
  const [run, setRun] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { data: views, mutate } = useDealViews(workspaceSlug);
  const { isAdmin } = useReader(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const view = views?.find(({ id }) => id === shown.viewId);
  const part = getPart(shown);
  const isChanged = view
    ? !isEqual(getSavedPart(view), part)
    : Object.keys(part.filters).length > 0 || Boolean(part.sort);

  const openForm = (form: "new" | "edit"): void => {
    setRun(run + 1);
    setOpen(form);
  };
  const close = (): void => setOpen(undefined);

  const showView = (next: TDealView | undefined): void =>
    onShow(
      next
        ? { ...getSavedPart(next), sort: next.sort || undefined, viewId: next.id }
        : { filters: {}, sort: undefined, viewId: undefined }
    );

  const handleSaved = (saved: TDealView): void => {
    void mutate();
    onShow({ viewId: saved.id });
  };

  const handleSaveChanges = async (): Promise<void> => {
    if (!view) return;
    setIsBusy(true);
    try {
      await dealService.updateView(workspaceSlug, view.id, part);
      await mutate();
    } catch (error) {
      showTimeError(t("deals.views.failed"), error, t("client_portal.common.try_again"));
    }
    setIsBusy(false);
  };

  const handleDelete = async (): Promise<void> => {
    if (!view) return;
    setIsBusy(true);
    try {
      await dealService.removeView(workspaceSlug, view.id);
      showView(undefined);
      close();
      void mutate();
    } catch (error) {
      showTimeError(t("deals.views.not_deleted"), error, t("client_portal.common.try_again"));
    }
    setIsBusy(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {Boolean(views?.length) && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                icon={<Icon icon={ChevronDownOutline} />}
                iconPosition="end"
                label={view?.name ?? t("deals.views.all")}
              />
            }
          />
          <MenuContent side="bottom" align="start">
            <MenuGroup aria-label={t("deals.views.label")}>
              <MenuItem label={t("deals.views.all")} selected={!view} onClick={() => showView(undefined)} />
              {views?.map((one) => (
                <MenuItem
                  key={one.id}
                  label={one.name}
                  secondaryText={one.is_shared ? t("deals.views.shared") : undefined}
                  selected={one.id === view?.id}
                  onClick={() => showView(one)}
                />
              ))}
            </MenuGroup>
            {view?.can_edit && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<Icon icon={EditOutline} />}
                  label={t("deals.views.edit")}
                  onClick={() => openForm("edit")}
                />
                <MenuItem
                  variant="danger"
                  icon={<Icon icon={DeleteOutline} />}
                  label={t("deals.views.delete")}
                  onClick={() => setOpen("delete")}
                />
              </>
            )}
          </MenuContent>
        </Menu>
      )}
      {isChanged && (
        <>
          {view?.can_edit && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("deals.views.save_changes")}
              loading={isBusy && open === undefined}
              onClick={() => void handleSaveChanges()}
            />
          )}
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            label={t(view ? "deals.views.save_as_new" : "deals.views.save")}
            onClick={() => openForm("new")}
          />
        </>
      )}
      <Dialog
        open={open === "new" || open === "edit"}
        onOpenChange={(isOpen) => {
          if (!isOpen) close();
        }}
      >
        <DialogContent size="sm">
          <ViewForm
            key={run}
            workspaceSlug={workspaceSlug}
            view={open === "edit" ? view : undefined}
            part={part}
            canShare={isAdmin}
            onSaved={handleSaved}
            onClose={close}
          />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("deals.views.delete_title", { name: view?.name ?? "" })}
        content={t(view?.is_shared ? "deals.views.delete_shared" : "deals.views.delete_text")}
        primaryButtonText={{ loading: t("deals.views.delete"), default: t("deals.views.delete") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isBusy}
        handleClose={close}
        handleSubmit={handleDelete}
      />
    </div>
  );
});
