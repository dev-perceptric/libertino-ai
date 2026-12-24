/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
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
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetSettings, TClientSees } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useClients } from "@/hooks/use-clients";
// services
import type { TBudgetReader } from "@/services/budget.service";
import { BudgetService } from "@/services/budget.service";
// local imports
import { ChoiceField } from "./choice-field";

const budgetService = new BudgetService();

const CHOICES: TClientSees[] = ["nothing", "hours", "money"];
const LINK =
  "rounded-sm text-body-sm-medium text-accent-primary outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid";

type TShared = Pick<
  TBudgetSettings,
  "client_sees" | "client_sees_names" | "client_sees_notes" | "client_sees_planned_hours" | "tells_client"
>;
type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  reader: TBudgetReader;
  onSaved: (budget: TBudgetDetail) => void;
};

function ClientSeesForm(props: Props & { onClose: () => void }) {
  const { workspaceSlug, budget, reader, onSaved, onClose } = props;
  const client = budget.client_name;
  // states
  const [initial] = useState<TShared>({
    client_sees: budget.client_sees ?? "nothing",
    client_sees_names: budget.client_sees_names ?? false,
    client_sees_notes: budget.client_sees_notes ?? false,
    client_sees_planned_hours: budget.client_sees_planned_hours ?? false,
    tells_client: budget.tells_client ?? false,
  });
  const [values, setValues] = useState(initial);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const company = clients?.find(({ id }) => id === budget.client_id);
  const isNobodyThere = company && !company.contacts.some(({ joined_at }) => joined_at);
  const change = (data: Partial<TShared>) => setValues((current) => ({ ...current, ...data }));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const changed = Object.fromEntries(
        Object.entries(values).filter(([field, value]) => value !== initial[field as keyof TShared])
      ) as Partial<TShared>;
      if (Object.keys(changed).length > 0)
        onSaved(await budgetService.updateBudget(workspaceSlug, budget.id, changed, reader));
      onClose();
    } catch (error) {
      showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("budget_limits.client.title", { client })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {isNobodyThere && (
              <p className="text-body-sm-regular text-secondary">
                {t("budget_limits.client.nobody", { client })}{" "}
                <Link href={`/${workspaceSlug}/clients/${budget.client_id}/?tab=people`} className={LINK}>
                  {t("budget_limits.client.people")}
                </Link>
              </p>
            )}
            <ChoiceField
              name="client_sees"
              label={t("budget_limits.client.label")}
              options={CHOICES.map((value) => ({
                value,
                label: t(`budget_limits.client.${value}`),
                description: t(`budget_limits.client.${value}_description`),
              }))}
              value={values.client_sees}
              onChange={(client_sees) => change({ client_sees })}
            />
            {values.client_sees !== "nothing" && (
              <div className="flex flex-col gap-3">
                <CheckboxField
                  size="lg"
                  label={t("budget_limits.client.names")}
                  checked={values.client_sees_names}
                  onCheckedChange={(isOn) => change({ client_sees_names: isOn })}
                />
                <CheckboxField
                  size="lg"
                  label={t("budget_limits.client.notes")}
                  description={t("budget_limits.client.notes_description")}
                  checked={values.client_sees_notes}
                  onCheckedChange={(isOn) => change({ client_sees_notes: isOn })}
                />
                <CheckboxField
                  size="lg"
                  label={t("budget_actions.planned_hours")}
                  checked={values.client_sees_planned_hours}
                  onCheckedChange={(isOn) => change({ client_sees_planned_hours: isOn })}
                />
                <CheckboxField
                  size="lg"
                  label={t("budget_limits.client.emails", {
                    first: budget.warn_first ?? 0,
                    second: budget.warn_second ?? 0,
                  })}
                  description={t("budget_limits.client.emails_description")}
                  checked={values.tells_client}
                  onCheckedChange={(isOn) => change({ tells_client: isOn })}
                />
              </div>
            )}
            <p className="text-body-xs-regular text-tertiary">
              {t(
                values.client_sees !== "nothing" && values.client_sees_planned_hours
                  ? "budget_actions.never_but_planned"
                  : "budget_limits.client.never"
              )}
            </p>
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={t("budgets.save")} loading={isSaving} />
      </DialogActions>
    </form>
  );
}

/** What the client can see of this budget, with a way to change it and to look at it as they do. */
export const ClientSees = observer(function ClientSees(props: Props) {
  const { workspaceSlug, budget } = props;
  const [isOpen, setIsOpen] = useState(false);
  const { allowPermissions } = useUserPermissions();
  const { t } = useTranslation();
  // Only admins look at the portal as a client
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const sees = budget.client_sees ?? "nothing";
  const close = () => setIsOpen(false);

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm-regular text-secondary">
      <span>
        {t("budget_limits.client.row", { client: budget.client_name, what: t(`budget_limits.client.row_${sees}`) })}
      </span>
      <button type="button" className={LINK} onClick={() => setIsOpen(true)}>
        {t("budget_limits.client.change")}
      </button>
      {isAdmin && sees !== "nothing" && (
        <Link href={`/portal/${workspaceSlug}/budget/${budget.id}/?preview=${budget.client_id}`} className={LINK}>
          {t("budget_limits.client.preview", { client: budget.client_name })}
        </Link>
      )}
      <Dialog open={isOpen} onOpenChange={(open) => setIsOpen(open)}>
        <DialogContent size="sm">
          <ClientSeesForm {...props} onClose={close} />
        </DialogContent>
      </Dialog>
    </div>
  );
});
