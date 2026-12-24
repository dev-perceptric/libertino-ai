/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { CalendarOutline, DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealStep } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// services
import { DealService } from "@/services/deal.service";
// local imports
import { LateText } from "../deal-facts";
import { useShortDay } from "../helper";
import { winWizard } from "../opener";
import { StepForm } from "./step-form";
import type { TDealChanges } from "./use-deal-changes";

const dealService = new DealService();

type Props = { workspaceSlug: string; deal: TDealDetail; canChange: boolean; changes: TDealChanges };

/** What to do next on a deal, and what was done. */
export const DealSteps = observer(function DealSteps(props: Props) {
  const { workspaceSlug, deal, canChange, changes } = props;
  // states
  const [editing, setEditing] = useState<string>();
  // Nothing: it wasn't asked yet
  const [asksNext, setAsksNext] = useState<boolean>();
  const [showsDone, setShowsDone] = useState(false);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const formatDay = useShortDay();
  const { t } = useTranslation();
  // derived values
  const waiting = deal.steps.filter(({ done_at }) => !done_at);
  const done = deal.steps.filter(({ done_at }) => done_at);
  const canAdd = canChange && deal.state === "open";
  const canTick = !deal.start_job;

  const getText = ({ kind, text }: TDealStep): string => (kind === "start_work" ? t("deals.steps.start_work") : text);

  const handleTick = async (step: TDealStep, isDone: boolean): Promise<void> => {
    const isSaved = await changes.run(() => dealService.updateStep(workspaceSlug, step.id, { is_done: isDone }));
    // While it's fresh in their mind
    if (isSaved && isDone && canAdd) setAsksNext(true);
  };

  const renderStep = (step: TDealStep): ReactNode => {
    if (editing === step.id)
      return (
        <li key={step.id} className="py-1.5">
          <StepForm
            deal={deal}
            initial={{ text: step.text, personId: step.person?.id ?? null, dueOn: step.due_on }}
            submitLabel={t("client_portal.common.save")}
            cancelLabel={t("client_portal.common.cancel")}
            hasFocus
            onSubmit={async (data) => {
              const isSaved = await changes.run(() => dealService.updateStep(workspaceSlug, step.id, data));
              if (isSaved) setEditing(undefined);
              return isSaved;
            }}
            onCancel={() => setEditing(undefined)}
          />
        </li>
      );
    const isDone = Boolean(step.done_at);
    const canMoveDay = step.can_edit && canTick && !isDone;
    return (
      <li key={step.id} className="flex min-h-10 items-center gap-3">
        <Checkbox
          aria-label={t(isDone ? "deals.steps.reopen" : "deals.steps.tick", { step: getText(step) })}
          checked={isDone}
          disabled={!step.can_edit || !canTick}
          onCheckedChange={(checked) => void handleTick(step, checked === true)}
        />
        <div className="flex min-w-0 flex-1 flex-col items-start py-1 sm:flex-row sm:items-center sm:gap-3">
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 sm:flex-1">
            <span
              className={cn(
                "min-w-0 text-body-sm-regular break-words",
                isDone ? "text-tertiary line-through" : "text-primary"
              )}
            >
              {getText(step)}
            </span>
            {step.person && <span className="text-body-xs-regular text-tertiary">{step.person.name}</span>}
            {canMoveDay && step.is_late && (
              <LateText isLate className="text-body-xs-regular">
                {t("deals.late")}
              </LateText>
            )}
            {step.kind === "start_work" && !isDone && canChange && (
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                label={t("deals.steps.start_work")}
                onClick={() => winWizard.open({ id: deal.id, name: deal.name, isWon: true })}
              />
            )}
          </span>
          {canMoveDay ? (
            <span className="shrink-0 max-sm:-ms-2">
              <DateSelect
                variant="select-ghost-md"
                value={step.due_on ? parseDay(step.due_on) : null}
                onChange={(date) =>
                  void changes.run(() =>
                    dealService.updateStep(workspaceSlug, step.id, {
                      due_on: date ? (toPayloadDate(date) ?? null) : null,
                    })
                  )
                }
                placeholder={t("deals.steps.by_when")}
                icon={<CalendarOutline />}
                clearable
                weekStartsOn={userProfile?.start_of_the_week}
              />
            </span>
          ) : (
            step.due_on && (
              <LateText isLate={step.is_late} className="shrink-0 text-body-xs-regular text-tertiary">
                {formatDay(step.due_on)}
              </LateText>
            )
          )}
        </div>
        {canChange && (
          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  variant="ghost"
                  size="sm"
                  aria-label={t("deals.steps.more", { step: getText(step) })}
                  icon={<Icon icon={MoreHorizontalOutline} />}
                />
              }
            />
            <MenuContent side="bottom" align="end">
              {!isDone && step.kind !== "start_work" && (
                <MenuItem
                  icon={<Icon icon={EditOutline} />}
                  label={t("deals.steps.edit")}
                  onClick={() => setEditing(step.id)}
                />
              )}
              <MenuItem
                icon={<Icon icon={DeleteOutline} />}
                label={t("deals.steps.delete")}
                onClick={() => void changes.run(() => dealService.removeStep(workspaceSlug, step.id))}
              />
            </MenuContent>
          </Menu>
        )}
      </li>
    );
  };

  if (!canAdd && !deal.steps.length) return null;
  return (
    <section aria-label={t("deals.steps.title")} className="flex flex-col gap-1">
      <h2 className="text-body-sm-semibold text-primary">{t("deals.steps.title")}</h2>
      {waiting.length ? (
        <ul className="flex flex-col">{waiting.map(renderStep)}</ul>
      ) : (
        !canAdd && <p className="text-body-sm-regular text-tertiary">{t("deals.steps.none")}</p>
      )}
      {canAdd && (
        <div className={cn("flex flex-col gap-2 pt-1", asksNext && "rounded-lg border border-subtle bg-layer-1 p-3")}>
          {asksNext && (
            <p role="status" className="text-body-sm-medium text-primary">
              {t("deals.steps.whats_next")}
            </p>
          )}
          <StepForm
            // Another form, so the focus goes to its field
            key={asksNext ? "next" : "add"}
            deal={deal}
            submitLabel={t("deals.steps.add")}
            cancelLabel={asksNext ? t("deals.steps.nothing") : undefined}
            // The form that comes after the question keeps the focus where the other one was
            hasFocus={asksNext !== undefined}
            onSubmit={async (data) => {
              const isSaved = await changes.run(() => dealService.addStep(workspaceSlug, deal.id, data));
              if (isSaved) setAsksNext(false);
              return isSaved;
            }}
            onCancel={asksNext ? () => setAsksNext(false) : undefined}
          />
        </div>
      )}
      {done.length > 0 && (
        <>
          <span className="-ms-2 self-start pt-1">
            <Button
              variant="ghost"
              size="sm"
              stretch="auto"
              aria-expanded={showsDone}
              label={t(showsDone ? "deals.steps.hide_done" : "deals.steps.show_done", { count: done.length })}
              onClick={() => setShowsDone((current) => !current)}
            />
          </span>
          {showsDone && <ul className="flex flex-col">{done.map(renderStep)}</ul>}
        </>
      )}
    </section>
  );
});
