/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
import { useSWRConfig } from "swr";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceGroup, TInvoiceProblem, TNewInvoice } from "@plane/types";
// components
import { useMoney } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { parseDay, today, toPayloadDate, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useClients } from "@/hooks/use-clients";
import { invoiceService, useInvoiceAccess, useInvoiceChoices } from "@/hooks/use-invoices";
// local imports
import { BudgetChoices, useReadPart } from "./budget-choices";
import type { TBudgetPick } from "./picks";
import { getFirstPick, hasHoursIn, hasPick, toInvoicePick } from "./picks";
import { useOverAgreed } from "./use-over-agreed";

const GROUPS: TInvoiceGroup[] = ["line", "work_item", "person", "week", "total"];

type Props = {
  workspaceSlug: string;
  /** Where it was opened from, so those questions are already answered */
  from?: { client?: string; budget?: string };
  isOpen: boolean;
  onClose: () => void;
};

function NewInvoiceSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, from, isOpen, onClose, onRestart } = props;
  // states
  const [clientId, setClientId] = useState(from?.client);
  // Nothing until someone picks for themselves
  const [chosenIds, setChosenIds] = useState<string[] | undefined>(from?.budget ? [from.budget] : undefined);
  const [until, setUntil] = useState(today);
  const [picks, setPicks] = useState<Record<string, TBudgetPick>>({});
  const [groupBy, setGroupBy] = useState<TInvoiceGroup>("line");
  const [isSaving, setIsSaving] = useState(false);
  const [invoice, setInvoice] = useState<TInvoice | undefined>();
  // router
  const router = useAppRouter();
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const { data: clients } = useClients(workspaceSlug);
  const { data: profile } = useUserProfile();
  const about = from?.budget ? { budget: from.budget } : clientId ? { client: clientId } : undefined;
  const {
    data: loaded,
    error,
    isValidating,
    mutate,
  } = useInvoiceChoices(workspaceSlug, isOpen ? about : undefined, until);
  const { mutate: mutateAll } = useSWRConfig();
  const { ask, dialog } = useOverAgreed();
  const readPart = useReadPart();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // derived values
  // While another client loads, the answer is still about the one before
  const choices = loaded && (!clientId || loaded.client_id === clientId) ? loaded : undefined;
  const active = clients?.filter(({ archived_at }) => !archived_at) ?? [];
  const budgets = choices?.budgets ?? [];
  // With one budget there's little to choose
  const budgetIds = chosenIds ?? (budgets.length === 1 ? [budgets[0].id] : []);
  const picked = budgets.filter(({ id }) => budgetIds.includes(id));
  const currency = picked[0]?.currency ?? choices?.currency ?? "USD";
  const pickOf = (id: string) => {
    const budget = budgets.find((row) => row.id === id);
    return picks[id] ?? (budget ? getFirstPick(budget) : undefined);
  };
  const isLoading = Boolean(about) && (!choices || (isValidating && loaded?.until !== until));
  const hasHours = picked.some((budget) => {
    const pick = pickOf(budget.id);
    return pick && hasHoursIn(budget, pick);
  });
  const hasUntil = picked.some((budget) => budget.choices.some(({ key }) => key === "hours"));

  const renderLoading = () => (error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />);

  const checkPicks = () => {
    const rows = picked.map((budget) => pickOf(budget.id));
    if (!rows.some((pick) => pick && hasPick(pick))) return t("invoices.wizard.pick_something");
    const wrong = rows.find((pick) => pick?.hasPart && readPart(pick) === undefined);
    if (!wrong) return undefined;
    return t(wrong.isPercent && wrong.part.trim() ? "invoices.wizard.percent_range" : "invoices.wizard.part_required");
  };

  const steps: TWizardStep[] = [
    ...(from
      ? []
      : [
          {
            id: "client",
            title: t("invoices.wizard.client_question"),
            description: clients && !active.length ? t("invoices.wizard.no_clients") : undefined,
            shortcut: "mod-enter" as const,
            validate: () =>
              clientId ? undefined : t(active.length ? "invoices.wizard.pick_client" : "invoices.wizard.no_clients"),
            isBusy: !clients,
            content: active.length ? (
              <WizardChoices
                options={active.map(({ id, name }) => ({ value: id, label: name }))}
                value={clientId}
                onChange={(id) => {
                  setClientId(id);
                  setChosenIds(undefined);
                  setPicks({});
                }}
              />
            ) : (
              <Link
                href={`/${workspaceSlug}/clients/`}
                className="text-body-md-medium text-accent-primary hover:underline"
                onClick={onClose}
              >
                {t("invoices.wizard.go_to_clients")}
              </Link>
            ),
          },
        ]),
    ...(from?.budget
      ? []
      : [
          {
            id: "budgets",
            title: t("invoices.wizard.budgets_question"),
            description:
              choices && !budgets.length ? (
                t(seesAll ? "invoices.wizard.nothing_type" : "invoices.wizard.nothing_to_bill")
              ) : (
                <>
                  {t("invoices.wizard.budgets_description")} {seesAll && t("invoices.wizard.budgets_empty_allowed")}
                </>
              ),
            shortcut: "mod-enter" as const,
            isBusy: isLoading,
            // Someone who only sees their own budgets needs one on it, or they couldn't open it
            validate: () => {
              if (picked.length || seesAll) return undefined;
              return t(budgets.length ? "invoices.wizard.pick_budget" : "invoices.wizard.nothing_to_bill");
            },
            content: choices ? (
              <div className="flex flex-col gap-3">
                {budgets.map((budget) => {
                  const hours = budget.choices.find(({ key }) => key === "hours");
                  const isOther = picked.length > 0 && budget.currency !== currency;
                  return (
                    <CheckboxField
                      key={budget.id}
                      size="lg"
                      label={budget.name}
                      description={
                        isOther
                          ? t("invoices.wizard.other_currency", { currency: budget.currency })
                          : [
                              budget.number,
                              budget.is_finished && t("budgets.list.finished"),
                              hours?.key === "hours" &&
                                hours.minutes > 0 &&
                                t("invoices.wizard.hours_worth", {
                                  hours: formatDuration(hours.minutes),
                                  amount: formatMoney(hours.amount, budget.currency),
                                }),
                            ]
                              .filter(Boolean)
                              .join(" · ")
                      }
                      checked={budgetIds.includes(budget.id)}
                      disabled={isOther}
                      onCheckedChange={(checked) =>
                        setChosenIds(checked ? [...budgetIds, budget.id] : budgetIds.filter((id) => id !== budget.id))
                      }
                    />
                  );
                })}
              </div>
            ) : (
              renderLoading()
            ),
          },
        ]),
    ...(from?.budget || picked.length
      ? [
          {
            id: "what",
            title: t("invoices.wizard.what_question"),
            description: t("invoices.wizard.what_description"),
            shortcut: "mod-enter" as const,
            isBusy: isLoading,
            validate: checkPicks,
            content: choices ? (
              <div className="flex flex-col gap-6">
                {picked.map((budget) => {
                  const pick = pickOf(budget.id);
                  if (!pick) return null;
                  return (
                    <fieldset key={budget.id} className="flex min-w-0 flex-col gap-3">
                      <legend className="mb-3 text-body-md-semibold break-words text-primary">{budget.name}</legend>
                      <BudgetChoices
                        budget={budget}
                        pick={pick}
                        onChange={(value) => setPicks((current) => ({ ...current, [budget.id]: value }))}
                      />
                    </fieldset>
                  );
                })}
                {hasUntil && (
                  <fieldset className="flex flex-col items-start gap-1.5">
                    <legend className="mb-1.5 text-body-sm-medium text-primary">{t("invoices.wizard.until")}</legend>
                    <DateSelect
                      variant="select-md"
                      value={parseDay(until)}
                      onChange={(date) => date && setUntil(toPayloadDate(date))}
                      weekStartsOn={profile?.start_of_the_week}
                      placeholder={t("invoices.wizard.until")}
                      icon={<CalendarOutline className="size-4" />}
                    />
                  </fieldset>
                )}
              </div>
            ) : (
              renderLoading()
            ),
          },
        ]
      : []),
    ...(hasHours
      ? [
          {
            id: "group",
            title: t("invoices.wizard.group_question"),
            description: t("invoices.wizard.group_description"),
            shortcut: "mod-enter" as const,
            content: (
              <WizardChoices
                options={GROUPS.map((value) => ({ value, label: t(`invoices.group.${value}`) }))}
                value={groupBy}
                onChange={(value) => setGroupBy(value as TInvoiceGroup)}
              />
            ),
          },
        ]
      : []),
  ];

  const create = async (data: TNewInvoice): Promise<TInvoice | undefined> => {
    try {
      return await invoiceService.create(workspaceSlug, data, today());
    } catch (problem) {
      const { code } = (problem ?? {}) as TInvoiceProblem;
      if (code !== "over_agreed" || data.is_confirmed) throw problem;
      return (await ask(problem as TInvoiceProblem, data.currency))
        ? create({ ...data, is_confirmed: true })
        : undefined;
    }
  };

  const handleSubmit = async () => {
    if (!choices) return { message: t("client_portal.common.try_again") };
    const rows = picked.flatMap((budget) => {
      const pick = pickOf(budget.id);
      if (!pick || !hasPick(pick)) return [];
      return [toInvoicePick(budget, pick, until, readPart(pick), hasHoursIn(budget, pick) ? groupBy : undefined)];
    });
    setIsSaving(true);
    try {
      const made = await create({ client_id: choices.client_id, currency, budgets: rows });
      if (!made) return { message: t("invoices.wizard.over_kept") };
      setInvoice(made);
      void mutateAll((key) => typeof key === "string" && key.startsWith("TIME_TRACKING"));
      return undefined;
    } catch (problem) {
      return { message: (problem as TInvoiceProblem | undefined)?.error ?? t("client_portal.common.try_again") };
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Wizard
        isOpen={isOpen}
        title={t("invoices.new")}
        steps={steps}
        submitLabel={t("invoices.wizard.create")}
        onSubmit={handleSubmit}
        onClose={onClose}
        onClosed={onRestart}
        hasChanges={isSaving || Boolean(Object.keys(picks).length || (!from && clientId))}
        done={{
          title: t("invoices.wizard.done_title"),
          description: t("invoices.wizard.done_description"),
          primaryAction: {
            label: t("invoices.wizard.open"),
            onClick: () => {
              onClose();
              if (invoice) router.push(`/${workspaceSlug}/invoices/${invoice.id}/`);
            },
          },
          secondaryAction: from ? undefined : { label: t("invoices.wizard.another"), onClick: onRestart },
        }}
      />
      {dialog}
    </>
  );
}

/** Asks who an invoice is for and what to bill. The draft it makes can still be changed. */
export function NewInvoiceWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <NewInvoiceSteps key={run} {...props} onRestart={restart} />;
}
