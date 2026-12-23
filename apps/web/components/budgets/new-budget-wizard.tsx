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
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { EUserPermissions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLinePayload } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudgetReader, useBudgets } from "@/hooks/use-budgets";
import { useClients } from "@/hooks/use-clients";
import { useMoneyAccess } from "@/hooks/use-money-access";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useNumbers } from "./helper";

const budgetService = new BudgetService();

const NO_PROJECT = "none";

type TStart = "fixed" | "open";

type Props = { workspaceSlug: string; isOpen: boolean; onClose: () => void };

const NewBudgetSteps = observer(function NewBudgetSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, isOpen, onClose, onRestart } = props;
  // states
  const [clientId, setClientId] = useState<string | undefined>();
  const [projectId, setProjectId] = useState<string | undefined>();
  const [start, setStart] = useState<TStart | undefined>();
  const [price, setPrice] = useState("");
  const [hours, setHours] = useState("");
  const [rate, setRate] = useState<string | undefined>();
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
  const reader = useBudgetReader();
  const { mutate } = useSWRConfig();
  const { read, edit } = useNumbers();
  const { t } = useTranslation();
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

  const steps: TWizardStep[] = [
    {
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
    },
    {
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
    },
    {
      id: "start",
      title: t("budgets.wizard.start_question"),
      description: t("budgets.wizard.start_description"),
      shortcut: "mod-enter",
      content: (
        <WizardChoices
          options={(["fixed", "open"] as const).map((value) => ({
            value,
            label: t(`budgets.wizard.${value}`),
            description: t(`budgets.wizard.${value}_description`),
          }))}
          value={start ?? "fixed"}
          onChange={(value) => setStart(value as TStart)}
        />
      ),
    },
    ...(start === "open"
      ? [
          {
            id: "rate",
            title: t("budgets.wizard.rate_question"),
            description: t("budgets.wizard.rate_description", { currency }),
            shortcut: "enter" as const,
            validate: () => (Number(read(hourlyRate)) > 0 ? undefined : t("budgets.wizard.rate_required")),
            content: (
              <WizardInput name="rate" inputMode="decimal" placeholder="90" value={hourlyRate} onChange={setRate} />
            ),
          },
        ]
      : [
          {
            id: "price",
            title: t("budgets.wizard.price_question"),
            description: t("budgets.wizard.price_description", { currency }),
            shortcut: "enter" as const,
            validate: () => (Number(read(price)) > 0 ? undefined : t("budgets.wizard.price_required")),
            content: (
              <WizardInput name="price" inputMode="decimal" placeholder="5000" value={price} onChange={setPrice} />
            ),
          },
          {
            id: "hours",
            title: t("budgets.wizard.hours_question"),
            description: t("budgets.wizard.hours_description"),
            shortcut: "enter" as const,
            canSkip: !hours.trim(),
            validate: () => (!hours.trim() || Number(read(hours)) > 0 ? undefined : t("budgets.wizard.hours_required")),
            content: (
              <WizardInput name="hours" inputMode="decimal" placeholder="40" value={hours} onChange={setHours} />
            ),
          },
        ]),
    {
      id: "name",
      title: t("budgets.wizard.name_question"),
      description: t("budgets.wizard.name_description"),
      shortcut: "enter",
      validate: () => (name ? undefined : t("budgets.edit.name_required")),
      content: <WizardInput name="name" maxLength={120} value={ownName ?? freeName} onChange={setOwnName} />,
    },
  ];

  const handleSubmit = async () => {
    if (!client) return { message: t("budgets.wizard.pick_client"), stepId: "client_id" };
    const plannedHours = read(hours);
    const line: TBudgetLinePayload =
      start === "open"
        ? { name, billing: "hours", unit: "hour", quantity: null, price: read(hourlyRate) }
        : {
            name,
            billing: "fixed",
            unit: "piece",
            quantity: "1",
            price: read(price),
            planned_minutes: plannedHours ? Math.round(Number(plannedHours) * 60) : null,
          };
    try {
      const data = { name, client_id: client.id, project_id: project?.id ?? null, lines: [line] };
      setBudget(await budgetService.createBudget(workspaceSlug, data, reader));
      void mutate((key) => typeof key === "string" && key.startsWith("TIME_TRACKING"));
      return undefined;
    } catch (error) {
      const { error: message, field } = (error ?? {}) as { error?: string; field?: string };
      return {
        message: message ?? t("client_portal.common.try_again"),
        stepId: field === "price" && start === "open" ? "rate" : field,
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
      hasChanges={Boolean(clientId || price || hours || ownName)}
      done={{
        title: t("budgets.wizard.done_title"),
        description:
          budget && t(budget.gets_time_by_itself ? "budgets.wizard.done_description" : "budgets.wizard.done_pick"),
        primaryAction: {
          label: t("budgets.wizard.open_budget"),
          onClick: () => {
            onClose();
            if (budget) router.push(`/${workspaceSlug}/budgets/${budget.id}/`);
          },
        },
        secondaryAction: { label: t("budgets.wizard.another"), onClick: onRestart },
      }}
    />
  );
});

/** Asks who a budget is for and what was agreed. It's ready after one or two numbers. */
export function NewBudgetWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <NewBudgetSteps key={run} {...props} onRestart={restart} />;
}
