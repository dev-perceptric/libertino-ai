/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@makeplane/propel/components/popover";
import { SelectField } from "@makeplane/propel/components/select-field";
import { ChevronDownOutline, ChevronUpOutline, DeleteOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ColorSwatchPicker, DragHandle, Sortable } from "@plane/blocks/common";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TDealError, TDealStage, TDealStages } from "@plane/types";
// components
import { TextCell } from "@/components/budgets/lines/text-cell";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsHeading } from "@/components/settings/heading";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useDealStages, useReloadDeals } from "@/hooks/use-deals";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";
// local imports
import { isOpenStage, useDealNames } from "../helper";
import { StageDot } from "../move-menu";

const dealService = new DealService();

const MAX_NAME = 60;
const MOST_CHANCE = 100;

/** The steps a deal goes through, in the order of the board. Won and Lost are always the last ones. */
export function Stages(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [name, setName] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [removing, setRemoving] = useState<TDealStage>();
  const [isRemoveOpen, setIsRemoveOpen] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  // hooks
  const { data, error, mutate } = useDealStages(workspaceSlug);
  const reload = useReloadDeals();
  const names = useDealNames();
  const { t } = useTranslation();
  // derived values
  const stages = data?.stages ?? [];
  const open = stages.filter(isOpenStage);
  const closed = stages.filter((stage) => !isOpenStage(stage));

  /** Shows the answer. Every deal carries its stage, so the rest follows. */
  const save = async (request: Promise<TDealStages>): Promise<"saved" | "failed"> => {
    try {
      await mutate(await request, { revalidate: false });
      void reload();
      return "saved";
    } catch (saveError) {
      showTimeError(t("deals.not_saved"), saveError, t("client_portal.common.try_again"));
      void mutate();
      return "failed";
    }
  };

  const handleOrder = async (next: TDealStage[]): Promise<void> => {
    if (!data) return;
    // The new order shows at once
    void mutate({ ...data, stages: [...next, ...closed] }, { revalidate: false });
    await save(
      dealService.orderStages(
        workspaceSlug,
        next.map(({ id }) => id)
      )
    );
  };

  const handleStep = async (stage: TDealStage, by: 1 | -1): Promise<void> => {
    const from = open.findIndex(({ id }) => id === stage.id);
    const others = open.filter(({ id }) => id !== stage.id);
    await handleOrder([...others.slice(0, from + by), stage, ...others.slice(from + by)]);
    setAnnouncement(t("deals.settings.moved", { stage: names.stage(stage), place: from + by + 1, count: open.length }));
  };

  const handleAdd = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsAdding(true);
    if ((await save(dealService.addStage(workspaceSlug, { name: name.trim() }))) === "saved") setName("");
    setIsAdding(false);
  };

  const handleRemove = async (): Promise<void> => {
    if (!removing) return;
    if (removing.count && !moveTo) {
      setMoveError(t("deals.settings.pick_stage"));
      return;
    }
    setIsRemoving(true);
    try {
      await mutate(await dealService.removeStage(workspaceSlug, removing.id, moveTo ?? undefined), {
        revalidate: false,
      });
      setIsRemoveOpen(false);
    } catch (removeError) {
      const { code, count, error: message } = removeError as TAnswerError & TDealError;
      // Someone put a deal in it in the meantime
      if (code === "has_deals" && count) setRemoving({ ...removing, count });
      else {
        setIsRemoveOpen(false);
        showTimeError(t("deals.settings.not_removed"), { error: message }, t("client_portal.common.try_again"));
      }
    }
    void reload();
    setIsRemoving(false);
  };

  const renderChance = (stage: TDealStage) => {
    const label = `${names.stage(stage)}: ${t("deals.fields.chance")}`;
    const shown = t("deals.chance.of", { chance: stage.chance });
    if (!isOpenStage(stage))
      return <span className="block px-3 text-end text-body-xs-regular text-tertiary tabular-nums">{shown}</span>;
    return (
      <TextCell
        label={label}
        shown={shown}
        typed={String(stage.chance)}
        isNumber
        check={(text) => {
          const chance = Number(text);
          const isFine = Boolean(text) && Number.isInteger(chance) && chance >= 0 && chance <= MOST_CHANCE;
          return isFine ? undefined : t("deals.chance.invalid");
        }}
        onSave={(text) => save(dealService.updateStage(workspaceSlug, stage.id, { chance: Number(text) }))}
      />
    );
  };

  const renderStage = (stage: TDealStage, index: number) => {
    const isOpen = isOpenStage(stage);
    const stageName = names.stage(stage);
    return (
      <div className="flex min-h-11 items-center gap-1 border-b border-subtle bg-surface-1 pe-1">
        <span className="flex w-7 shrink-0 justify-center pointer-coarse:hidden">
          {isOpen && open.length > 1 && <DragHandle className="bg-transparent" />}
        </span>
        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={t("deals.settings.color", { stage: stageName })}
                className="flex size-7 shrink-0 items-center justify-center rounded-sm hover:bg-layer-transparent-hover"
              >
                <StageDot color={stage.color} />
              </button>
            }
          />
          <PopoverContent variant="rich" side="bottom" align="start">
            <ColorSwatchPicker
              value={stage.color}
              onChange={(color) => void save(dealService.updateStage(workspaceSlug, stage.id, { color }))}
            />
          </PopoverContent>
        </Popover>
        <span className="min-w-0 flex-1">
          <TextCell
            label={t("deals.settings.stage_name")}
            shown={stageName}
            typed={stageName}
            isStrong
            maxLength={MAX_NAME}
            onSave={async (text) =>
              text ? save(dealService.updateStage(workspaceSlug, stage.id, { name: text })) : "dropped"
            }
          />
        </span>
        <span className="w-20 shrink-0">{renderChance(stage)}</span>
        <span className="flex w-9 shrink-0 justify-end">
          {isOpen && open.length > 1 && (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="sm"
                    aria-label={t("budgets.line.more", { name: stageName })}
                    icon={<Icon icon={MoreHorizontalOutline} />}
                  />
                }
              />
              <MenuContent side="bottom" align="end">
                <MenuItem
                  icon={<Icon icon={ChevronUpOutline} />}
                  label={t("budgets.line.move_up")}
                  disabled={!index}
                  onClick={() => void handleStep(stage, -1)}
                />
                <MenuItem
                  icon={<Icon icon={ChevronDownOutline} />}
                  label={t("budgets.line.move_down")}
                  disabled={index === open.length - 1}
                  onClick={() => void handleStep(stage, 1)}
                />
                <MenuSeparator />
                <MenuItem
                  variant="danger"
                  icon={<Icon icon={DeleteOutline} />}
                  label={t("deals.settings.remove")}
                  onClick={() => {
                    setRemoving(stage);
                    setMoveTo(null);
                    setMoveError(undefined);
                    setIsRemoveOpen(true);
                  }}
                />
              </MenuContent>
            </Menu>
          )}
        </span>
      </div>
    );
  };

  const renderBody = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <>
        <div className="flex flex-col border-t border-subtle">
          <Sortable
            id="deal-stages"
            data={open}
            keyExtractor={({ id }) => id}
            onChange={(next) => void handleOrder(next)}
            render={renderStage}
          />
          {closed.map((stage, index) => (
            <div key={stage.id}>{renderStage(stage, index)}</div>
          ))}
        </div>
        <span aria-live="polite" className="sr-only">
          {announcement}
        </span>
        <form onSubmit={(e) => void handleAdd(e)} noValidate className="flex flex-wrap items-end gap-2">
          <span className="min-w-48 flex-1 sm:max-w-80">
            <InputField
              size="md"
              orientation="vertical"
              name="stage_name"
              autoComplete="off"
              label={t("deals.settings.new_stage")}
              maxLength={MAX_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </span>
          <Button
            type="submit"
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("deals.settings.add_stage")}
            loading={isAdding}
            disabled={!name.trim()}
          />
        </form>
        <ConfirmDialog
          isOpen={isRemoveOpen}
          title={t("deals.settings.remove_title", { stage: removing ? names.stage(removing) : "" })}
          content={t(removing?.count ? "deals.settings.remove_with_deals" : "deals.settings.remove_text")}
          primaryButtonText={{ loading: t("deals.settings.remove"), default: t("deals.settings.remove") }}
          secondaryButtonText={t("client_portal.common.cancel")}
          isSubmitting={isRemoving}
          handleClose={() => setIsRemoveOpen(false)}
          handleSubmit={handleRemove}
        >
          {removing?.count ? (
            <SelectField
              size="lg"
              label={t("deals.settings.where_to", { count: removing.count })}
              placeholder={t("deals.settings.pick_stage")}
              options={open
                .filter(({ id }) => id !== removing.id)
                .map((stage) => ({ value: stage.id, label: names.stage(stage) }))}
              value={moveTo}
              error={moveError}
              onValueChange={(id) => {
                setMoveTo(id);
                setMoveError(undefined);
              }}
            />
          ) : null}
        </ConfirmDialog>
      </>
    );
  };

  return (
    <section className="flex flex-col gap-4">
      <SettingsHeading
        variant="h5"
        title={t("deals.settings.stages")}
        description={t("deals.settings.stages_description")}
      />
      {renderBody()}
    </section>
  );
}
