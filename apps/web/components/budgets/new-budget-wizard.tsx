/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useSWRConfig } from "swr";
// plane imports
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { EUserPermissions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TBillsAt, TBudgetDetail, TBudgetLinePayload, TEvery, TNewBudgetPayload } from "@plane/types";
// components
import { parseDay, today, toPayloadDate, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserProfile } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudgetReader, useBudgets } from "@/hooks/use-budgets";
import { useClients } from "@/hooks/use-clients";
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { plannedInvoicesService } from "@/hooks/use-planned-invoices";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useDay, useNumbers } from "./helper";
import { FeeNote, FirstMonthStep, useFirstMonth } from "./retainer/first-month-step";
import { getPeriodOf } from "./retainer/period-name";

const budgetService = new BudgetService();

const NO_PROJECT = "none";

const EVERY: TEvery[] = ["month", "week", "quarter", "year"];

const BY_HAND = "by_hand";

type TStart = "fixed" | "retainer" | "open";
const STARTS = { agreed: "retainer", worked: "open" } as const satisfies Record<string, TStart>;

type Props = {
  workspaceSlug: string;
  isOpen: boolean;
  onClose: () => void;
  /** The client someone starts from. Their monthly hours become this budget. */
  initial?: { client_id: string; hours: number };
  /** The client to begin with. Everything else is still open. */
  clientId?: string;
  onCreated?: () => void;
};

const NewBudgetSteps = observer(function NewBudgetSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, isOpen, onClose, onRestart, initial, onCreated } = props;
  // states
  const [clientId, setClientId] = useState(initial?.client_id ?? props.clientId);
  const [projectId, setProjectId] = useState<string | undefined>();
  const [start, setStart] = useState<TStart>(initial ? "retainer" : "fixed");
  const [every, setEvery] = useState<TEvery>("month");
  const [price, setPrice] = useState("");
  const [hours, setHours] = useState("");
  const [ownHours, setOwnHours] = useState<string | undefined>();
  const [rate, setRate] = useState<string | undefined>();
  const [startsOn, setStartsOn] = useState<string | null>(() => getPeriodOf(today(), "month").starts_on);
  const [isByDay, setIsByDay] = useState(false);
  const [billsAt, setBillsAt] = useState<TBillsAt>("");
  const [isPlanMissed, setIsPlanMissed] = useState(false);
  const [ownName, setOwnName] = useState<string | undefined>();
  const [budget, setBudget] = useState<TBudgetDetail | undefined>();
  // router
  const router = useAppRouter();
  // store hooks
  const { getProjectById } = useProject();
  const { currentWorkspace } = useWorkspace();
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const { data: list } = useBudgets(workspaceSlug);
  const { canView: canInvoice } = useInvoiceAccess(workspaceSlug);
  const reader = useBudgetReader();
  const { mutate } = useSWRConfig();
  const { data: userProfile } = useUserProfile();
  const { read, edit } = useNumbers();
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  // derived values
  const client = clients?.find(({ id }) => id === clientId);
  const active = clients?.filter(({ archived_at }) => !archived_at);
  // Someone who only sees their own budgets makes them for work they're on the team of
  const isOwnWork = (id: string) => seesAll || Number(getProjectById(id)?.member_role ?? 0) >= EUserPermissions.MEMBER;
  const choices = active?.filter(({ project_ids }) => seesAll || project_ids.some(isOwnWork));
  const noClients = t(active?.length ? "budgets.wizard.no_own_clients" : "budgets.wizard.no_clients");
  const projects = (client?.project_ids ?? []).filter(isOwnWork).flatMap((id) => getProjectById(id) ?? []);
  const pickedId = projectId ?? projects[0]?.id ?? NO_PROJECT;
  const project = projects.find(({ id }) => id === pickedId);
  const currency = client?.currency ?? currentWorkspace?.currency ?? "USD";
  // Starts with what this client usually pays
  const hourlyRate = rate ?? edit(client?.hourly_rate ? String(client.hourly_rate) : "");
  // A second budget for the same work gets a number, so people can tell them apart when they log time
  const baseName = (project?.name ?? client?.name ?? "").slice(0, 110);
  const taken = new Set(list?.budgets.map((other) => other.name.toLowerCase()));
  let freeName = baseName;
  for (let count = 2; taken.has(freeName.toLowerCase()); count++) freeName = `${baseName} ${count}`;
  const name = (ownName ?? freeName).trim();
  // How many hours each month. The offer on the client page fills them in
  const monthlyHours = ownHours ?? (initial ? edit(String(initial.hours)) : "");
  const amounts = useFirstMonth(workspaceSlug, {
    every,
    starts_on: startsOn ?? today(),
    quantity: start === "retainer" ? read(monthlyHours) : undefined,
    price: read(hourlyRate),
    currency,
  });
  const isPartial = Boolean(startsOn && startsOn !== getPeriodOf(startsOn, every).starts_on);

  const rateStep: TWizardStep = {
    id: "rate",
    title: t("budgets.wizard.rate_question"),
    description: t("budgets.wizard.rate_description", { currency }),
    shortcut: "enter",
    validate: () => (Number(read(hourlyRate)) > 0 ? undefined : t("budgets.wizard.rate_required")),
    content: <WizardInput name="rate" inputMode="decimal" placeholder="90" value={hourlyRate} onChange={setRate} />,
  };

  const retainerSteps: TWizardStep[] = [
    {
      id: "every",
      title: t("retainers.wizard.every_question"),
      description: t("retainers.wizard.every_description"),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={EVERY.map((value) => ({ value, label: t(`retainers.every.${value}`) }))}
          value={every}
          onChange={(value) => {
            setEvery(value as TEvery);
            setStartsOn(getPeriodOf(today(), value as TEvery).starts_on);
          }}
        />
      ),
    },
    {
      id: "quantity",
      title: t("retainers.wizard.hours_question", { every }),
      description: t("retainers.wizard.hours_description", { every }),
      shortcut: "enter",
      validate: () => (Number(read(monthlyHours)) > 0 ? undefined : t("budgets.wizard.hours_required")),
      content: (
        <WizardInput name="quantity" inputMode="decimal" placeholder="40" value={monthlyHours} onChange={setOwnHours} />
      ),
    },
    {
      ...rateStep,
      description: (
        <>
          {rateStep.description}{" "}
          <FeeNote amounts={amounts} every={every} currency={currency} hasNumbers={Number(read(hourlyRate)) > 0} />
        </>
      ),
    },
    {
      id: "starts_on",
      title: t("retainers.wizard.starts_question"),
      description: t("retainers.wizard.starts_description", { every }),
      shortcut: "mod-enter",
      validate: () => (startsOn ? undefined : t("retainers.wizard.starts_required")),
      content: (
        <DateSelect
          variant="select-md"
          className="w-full max-w-60"
          value={startsOn ? parseDay(startsOn) : null}
          onChange={(date) => setStartsOn(date ? toPayloadDate(date) : null)}
          weekStartsOn={userProfile?.start_of_the_week}
          placeholder={t("budgets.edit.no_day")}
          icon={<CalendarOutline />}
        />
      ),
    },
    ...(isPartial && startsOn
      ? [
          {
            id: "is_first_by_day",
            title: t("retainers.wizard.first_question", { every }),
            description:
              amounts.data &&
              t("retainers.wizard.first_description", {
                days: amounts.data.days,
                of_days: amounts.data.of_days,
                date: formatDay(startsOn),
              }),
            shortcut: "mod-enter" as const,
            isBusy: amounts.isLoading,
            content: <FirstMonthStep amounts={amounts} currency={currency} isByDay={isByDay} onChange={setIsByDay} />,
          },
        ]
      : []),
    ...(canInvoice
      ? [
          {
            id: "invoices",
            title: t("planned_invoices.retainer.wizard_question"),
            description: t("planned_invoices.retainer.wizard_description"),
            shortcut: "mod-enter" as const,
            content: (
              <WizardChoices
                options={[
                  {
                    value: BY_HAND,
                    label: t("planned_invoices.retainer.myself"),
                    description: t("planned_invoices.retainer.myself_hint"),
                  },
                  ...(["start", "end"] as const).map((value) => ({
                    value,
                    label: t(`planned_invoices.retainer.at_${value}`, { every }),
                    description: t(`planned_invoices.retainer.at_${value}_hint`),
                  })),
                ]}
                value={billsAt || BY_HAND}
                onChange={(value) => setBillsAt(value === "start" || value === "end" ? value : "")}
              />
            ),
          },
        ]
      : []),
  ];

  const clientStep: TWizardStep = {
    id: "client_id",
    title: t("budgets.wizard.client_question"),
    description: choices && (choices.length ? t("budgets.wizard.client_description") : noClients),
    shortcut: "mod-enter",
    validate: () => (client ? undefined : choices?.length ? t("budgets.wizard.pick_client") : noClients),
    isBusy: !clients,
    content: choices?.length ? (
      <WizardChoices
        options={choices.map((row) => ({ value: row.id, label: row.name }))}
        value={clientId}
        onChange={(id) => {
          setClientId(id);
          setProjectId(undefined);
          setRate(undefined);
        }}
      />
    ) : active?.length ? null : (
      <Link
        href={`/${workspaceSlug}/clients/`}
        className="text-body-md-medium text-accent-primary hover:underline"
        onClick={onClose}
      >
        {t("budgets.wizard.go_to_clients")}
      </Link>
    ),
  };

  const projectStep: TWizardStep = {
    id: "project_id",
    title: t("budgets.wizard.project_question"),
    description: t("budgets.wizard.project_description"),
    shortcut: "mod-enter",
    content: (
      <WizardChoices
        options={[
          ...projects.map((row) => ({ value: row.id, label: row.name })),
          {
            value: NO_PROJECT,
            label: t("budgets.wizard.no_project"),
            description: t("budgets.wizard.no_project_description"),
          },
        ]}
        value={pickedId}
        onChange={setProjectId}
      />
    ),
  };

  const startStep: TWizardStep = initial
    ? {
        id: "start",
        title: t("retainers.wizard.pays_question", { client: client?.name ?? "" }),
        shortcut: "mod-enter",
        content: (
          <WizardChoices
            options={(["agreed", "worked"] as const).map((value) => ({
              value: STARTS[value],
              label: t(`retainers.wizard.pays_${value}`),
              description: t(`retainers.wizard.pays_${value}_description`),
            }))}
            value={start}
            onChange={(value) => setStart(value as TStart)}
          />
        ),
      }
    : {
        id: "start",
        title: t("budgets.wizard.start_question"),
        description: t("budgets.wizard.start_description"),
        shortcut: "mod-enter",
        content: (
          <WizardChoices
            options={[
              {
                value: "fixed",
                label: t("budgets.wizard.fixed"),
                description: t("budgets.wizard.fixed_description"),
              },
              {
                value: "retainer",
                label: t("retainers.wizard.retainer"),
                description: t("retainers.wizard.retainer_description"),
              },
              {
                value: "open",
                label: t("budgets.wizard.open"),
                description: t("budgets.wizard.open_description"),
              },
            ]}
            value={start}
            onChange={(value) => setStart(value as TStart)}
          />
        ),
      };

  const fixedSteps: TWizardStep[] = [
    {
      id: "price",
      title: t("budgets.wizard.price_question"),
      description: t("budgets.wizard.price_description", { currency }),
      shortcut: "enter" as const,
      validate: () => (Number(read(price)) > 0 ? undefined : t("budgets.wizard.price_required")),
      content: <WizardInput name="price" inputMode="decimal" placeholder="5000" value={price} onChange={setPrice} />,
    },
    {
      id: "hours",
      title: t("budgets.wizard.hours_question"),
      description: t("budgets.wizard.hours_description"),
      shortcut: "enter" as const,
      canSkip: !hours.trim(),
      validate: () => (!hours.trim() || Number(read(hours)) > 0 ? undefined : t("budgets.wizard.hours_required")),
      content: <WizardInput name="hours" inputMode="decimal" placeholder="40" value={hours} onChange={setHours} />,
    },
  ];

  const stepsOf: Record<TStart, TWizardStep[]> = { fixed: fixedSteps, retainer: retainerSteps, open: [rateStep] };
  const steps: TWizardStep[] = [
    ...(initial ? [startStep] : [clientStep]),
    // With one project there's nothing to pick
    ...(initial && projects.length < 2 ? [] : [projectStep]),
    ...(initial ? [] : [startStep]),
    ...stepsOf[start],
    {
      id: "name",
      title: t("budgets.wizard.name_question"),
      description: (
        <>
          {t("budgets.wizard.name_description")}
          {initial && (
            <span className="mt-1 block">
              {t("retainers.wizard.replaces", { hours: formatDuration(Math.round(initial.hours * 60)) })}
            </span>
          )}
        </>
      ),
      shortcut: "enter",
      validate: () => (name ? undefined : t("budgets.edit.name_required")),
      content: <WizardInput name="name" maxLength={120} value={ownName ?? freeName} onChange={setOwnName} />,
    },
  ];

  /** The budget is there by now, so it only says that this part didn't work. */
  const planInvoices = async (budgetId: string) => {
    const bills_from = getPeriodOf(startsOn ?? today(), every).starts_on;
    try {
      await plannedInvoicesService.updateInvoicing(workspaceSlug, budgetId, { bills_at: billsAt, bills_from }, today());
    } catch {
      setIsPlanMissed(true);
    }
  };

  const handleSubmit = async () => {
    if (!client) return { message: t("budgets.wizard.pick_client"), stepId: "client_id" };
    const plannedHours = read(hours);
    const byTheHour = { name, billing: "hours", unit: "hour", price: read(hourlyRate) } as const;
    const lines: Record<TStart, TBudgetLinePayload> = {
      open: { ...byTheHour, quantity: null },
      retainer: { ...byTheHour, quantity: read(monthlyHours) },
      fixed: {
        name,
        billing: "fixed",
        unit: "piece",
        quantity: "1",
        price: read(price),
        planned_minutes: plannedHours ? Math.round(Number(plannedHours) * 60) : null,
      },
    };
    try {
      const data: TNewBudgetPayload = {
        name,
        client_id: client.id,
        project_id: project?.id ?? null,
        lines: [lines[start]],
        ...(start === "retainer" && {
          kind: "retainer",
          every,
          starts_on: startsOn,
          is_first_by_day: isPartial && isByDay,
        }),
        ...(initial && { from_monthly_hours: true }),
      };
      const made = await budgetService.createBudget(workspaceSlug, data, reader);
      setBudget(made);
      if (start === "retainer" && canInvoice && billsAt) await planInvoices(made.id);
      void mutate((key) => typeof key === "string" && key.startsWith("TIME_TRACKING"));
      onCreated?.();
      return undefined;
    } catch (error) {
      const { error: message, field } = (error ?? {}) as { error?: string; field?: string };
      return {
        message: message ?? t("client_portal.common.try_again"),
        stepId: field === "price" && start !== "fixed" ? "rate" : field,
      };
    }
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("budgets.new")}
      steps={steps}
      submitLabel={t("budgets.wizard.create")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={Boolean((!initial && clientId !== props.clientId) || price || hours || ownHours || rate || ownName)}
      done={{
        title: t("budgets.wizard.done_title"),
        description:
          budget &&
          [
            t(budget.gets_time_by_itself ? "budgets.wizard.done_description" : "budgets.wizard.done_pick"),
            isPlanMissed && t("planned_invoices.retainer.wizard_not_saved"),
          ]
            .filter(Boolean)
            .join(" "),
        primaryAction: {
          label: t("budgets.wizard.open_budget"),
          onClick: () => {
            onClose();
            if (budget) router.push(`/${workspaceSlug}/budgets/${budget.id}/`);
          },
        },
        ...(!initial && { secondaryAction: { label: t("budgets.wizard.another"), onClick: onRestart } }),
      }}
    />
  );
});

/** Asks who a budget is for and what was agreed. It's ready after one or two numbers. */
export function NewBudgetWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <NewBudgetSteps key={run} {...props} onRestart={restart} />;
}
