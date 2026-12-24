/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TReminderPlan } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useShowProblem } from "@/components/invoices/helper";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { remindersService, useReminderPlans } from "@/hooks/use-reminders";
// local imports
import { useReminderMoment } from "./helper";
import { PlanDialog } from "./plan-dialog";
import { ReminderPreview } from "./reminder-preview";

/** The plans of reminders: on which days they go out, what they say, and which clients follow them. */
export const PlansPage = observer(function PlansPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [editing, setEditing] = useState<TReminderPlan | undefined>();
  const [isEditing, setIsEditing] = useState(false);
  const [deleting, setDeleting] = useState<TReminderPlan | undefined>();
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { seesAll, canView } = useInvoiceAccess(workspaceSlug);
  const { workspaceUserInfo } = useUserPermissions();
  const { data, error, mutate } = useReminderPlans(workspaceSlug);
  const { t } = useTranslation();
  const getMoment = useReminderMoment();
  const showProblem = useShowProblem();

  const show = (plans: { plans: TReminderPlan[] }) => void mutate(plans, { revalidate: false });

  // Two states, so the title stays while the window closes
  const open = (plan?: TReminderPlan) => {
    setEditing(plan);
    setIsEditing(true);
  };

  const run = async (change: () => Promise<{ plans: TReminderPlan[] }>) => {
    try {
      show(await change());
    } catch (problem) {
      showProblem(problem, t("invoice_reminders.plan.failed"));
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    await run(() => remindersService.removePlan(workspaceSlug, deleting.id));
    setIsDeleting(false);
    setDeleting(undefined);
  };

  const renderPlan = (plan: TReminderPlan) => (
    <li key={plan.id} className="flex flex-col gap-4 rounded-lg border border-subtle p-4">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <h4 className="text-body-sm-semibold break-words text-primary">{plan.name}</h4>
            {plan.is_default && <Badge variant="brand" size="sm" label={t("invoice_reminders.plan.usual")} />}
          </span>
          <span className="text-body-xs-regular text-tertiary">
            {[
              t("invoice_reminders.plan.clients", { count: plan.clients }),
              plan.asks_first && t("invoice_reminders.plan.asks_first_on"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        {seesAll && (
          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  variant="ghost"
                  size="md"
                  aria-label={t("payments.card.more", { name: plan.name })}
                  icon={<Icon icon={MoreHorizontalOutline} />}
                />
              }
            />
            <MenuContent side="bottom" align="end">
              <MenuItem label={t("invoice_reminders.plan.change")} onClick={() => open(plan)} />
              {!plan.is_default && (
                <>
                  <MenuItem
                    label={t("invoice_reminders.plan.make_usual")}
                    onClick={() =>
                      void run(() => remindersService.updatePlan(workspaceSlug, plan.id, { is_default: true }))
                    }
                  />
                  <MenuItem
                    variant="danger"
                    label={t("invoice_reminders.plan.delete")}
                    onClick={() => setDeleting(plan)}
                  />
                </>
              )}
            </MenuContent>
          </Menu>
        )}
      </div>
      <ol className="flex flex-col">
        {plan.steps.map(({ days, subject, text }) => (
          <li key={days} className="group/step relative flex gap-3 pb-3 last:pb-0">
            <span
              aria-hidden="true"
              className="absolute start-[4.5px] top-5 -bottom-4 w-px bg-layer-3 group-last/step:hidden"
            />
            <span aria-hidden="true" className="z-[1] mt-3.5 size-2.5 shrink-0 rounded-full bg-accent-primary" />
            <div className="min-w-0 flex-1">
              <Collapsible trigger={getMoment(days)}>
                <ReminderPreview days={days} subject={subject} text={text} />
              </Collapsible>
            </div>
          </li>
        ))}
      </ol>
    </li>
  );

  const renderContent = () => {
    if (workspaceUserInfo[workspaceSlug] && !canView)
      return <p className="text-body-sm-regular text-secondary">{t("invoice_reminders.ask_admin")}</p>;
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <>
        <ul className="flex flex-col gap-4">{data.plans.map(renderPlan)}</ul>
        <p className="text-body-xs-regular text-tertiary">
          {[
            t("invoice_reminders.plan.weekend"),
            t(seesAll ? "invoice_reminders.changes_count" : "invoice_reminders.ask_admin"),
          ].join(" ")}
        </p>
      </>
    );
  };

  return (
    <WorkspaceSettingsPageFrame
      settingsKey="reminders"
      description={t("invoice_reminders.description")}
      control={
        data &&
        seesAll && (
          <Button
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("invoice_reminders.plan.add")}
            onClick={() => open()}
          />
        )
      }
    >
      {renderContent()}
      <PlanDialog
        workspaceSlug={workspaceSlug}
        plan={editing}
        usual={data?.plans.find(({ is_default }) => is_default)}
        isOpen={isEditing}
        onSaved={show}
        onClose={() => setIsEditing(false)}
      />
      <ConfirmDialog
        isOpen={Boolean(deleting)}
        title={t("invoice_reminders.plan.delete_title", { name: deleting?.name ?? "" })}
        content={t("invoice_reminders.plan.delete_description")}
        primaryButtonText={{
          loading: t("client_portal.common.removing"),
          default: t("invoice_reminders.plan.delete"),
        }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isDeleting}
        handleClose={() => setDeleting(undefined)}
        handleSubmit={handleDelete}
      />
    </WorkspaceSettingsPageFrame>
  );
});
