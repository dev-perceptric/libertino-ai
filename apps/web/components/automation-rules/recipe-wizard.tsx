/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardInput, WizardTextArea } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRuleDetail, TRuleClock, TRuleOptions, TRulePerson, TRuleRecipe } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useAppRouter } from "@/hooks/use-app-router";
import { useAutomationSettings, useRefreshRules } from "@/hooks/use-automation-rules";
// services
import { AutomationRulesService, RuleError } from "@/services/automation-rules.service";
// local imports
import { ClockFields, DEFAULT_CLOCK } from "./clock-fields";
import { getBuilderPath, getOffer, MAX_DAYS, MAX_SUBJECT, MAX_TEXT } from "./content";
import { PeoplePicker, ThingPicker } from "./pickers";
import { fillRecipe, getFirstAnswers } from "./recipe-content";
import { RuleSentence } from "./rule-sentence";
import { useRuleThings } from "./rule-things";
import { usePlaces } from "./use-places";

const rulesService = new AutomationRulesService();

const EVERYWHERE = "everywhere";
/** Between a few projects someone picks at a glance. With more of them, they search. */
const MAX_SHOWN_PROJECTS = 8;
const ONE_PROJECT = "one";
const MINUTES_IN_HOUR = 60;
const HOURS_IN_DAY = 24;

type Props = {
  recipe: TRuleRecipe;
  options: TRuleOptions;
  /** The project whose settings this was opened from */
  projectId?: string;
  isOpen: boolean;
  onClose: () => void;
};

/** One question: how to ask it, and when its answer will do. */
type TQuestion = {
  title: string;
  description?: string;
  shortcut: "enter" | "mod-enter";
  content: ReactNode;
  validate?: () => string | undefined;
};

const isTextValue = (value: unknown): value is string => typeof value === "string";
const toNumber = (value: unknown): number => (value === "" || value === null ? Number.NaN : Number(value));

const RecipeSteps = observer(function RecipeSteps(props: Props & { onRestart: () => void }) {
  const { recipe, options, projectId, isOpen, onClose, onRestart } = props;
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug, getThings, writer } = useRuleThings();
  const refresh = useRefreshRules(workspaceSlug);
  const { data: settings } = useAutomationSettings(workspaceSlug);
  const { getProjectById } = useProject();
  const { isAdmin, getOwn } = usePlaces(workspaceSlug);
  // states
  // A project, everywhere, or nothing while someone still has to pick a project
  const [where, setWhere] = useState(projectId ?? (isAdmin ? EVERYWHERE : ""));
  const [answers, setAnswers] = useState(() => getFirstAnswers(recipe, t));
  const [hasChanges, setHasChanges] = useState(false);
  const [picked, setPicked] = useState("on");
  const [saved, setSaved] = useState<TAutomationRuleDetail>();
  // derived values
  const roles = getOffer(recipe.trigger, options)?.roles ?? [];
  const title = t(`automation_rules.recipes.${recipe.key}.title`);

  const answer = (key: string, value: unknown) => {
    setAnswers((current) => ({ ...current, [key]: value }));
    setHasChanges(true);
  };

  const askNumber = (key: string, limit: number, scale = 1): TQuestion => {
    const value = answers[key];
    const shown = typeof value === "number" ? String(value / scale) : "";
    return {
      title: t(`automation_rules.recipe.${key === "days" ? "days" : "hours"}`),
      shortcut: "enter",
      validate: () => {
        const amount = toNumber(shown);
        const isValid = amount >= 1 && amount <= limit && Number.isInteger(amount * scale);
        return isValid ? undefined : t(`automation_rules.recipe.${key === "days" ? "days" : "hours"}_required`);
      },
      content: (
        <WizardInput
          type="number"
          inputMode="numeric"
          name={key}
          min={1}
          max={limit}
          value={shown}
          onChange={(text) => answer(key, text ? Number(text) * scale : null)}
        />
      ),
    };
  };

  const askPeople = (key: string): TQuestion => {
    // Set by this question alone, and by the empty list the recipe starts with
    const value = (answers[key] ?? []) as TRulePerson[];
    return {
      title: t(`automation_rules.recipe.${key}`),
      shortcut: "mod-enter",
      validate: () => (value.length ? undefined : t("automation_rules.recipe.people_required")),
      content: (
        <PeoplePicker
          label={t(`automation_rules.recipe.${key}`)}
          isLabelHidden
          roles={roles}
          value={value}
          onChange={(people) => answer(key, people)}
        />
      ),
    };
  };

  const askText = (key: string): TQuestion => {
    const value = answers[key];
    const text = isTextValue(value) ? value : "";
    const shared = { name: key, value: text, onChange: (newText: string) => answer(key, newText) };
    return {
      title: t(`automation_rules.recipe.${key}`),
      description: t("automation_rules.recipe.text_hint"),
      shortcut: key === "subject" ? "enter" : "mod-enter",
      validate: () => (text.trim() ? undefined : t("automation_rules.recipe.text_required")),
      content:
        key === "subject" ? (
          <WizardInput maxLength={MAX_SUBJECT} {...shared} />
        ) : (
          <WizardTextArea maxLength={MAX_TEXT} {...shared} />
        ),
    };
  };

  const askProject = (key: string): TQuestion => {
    const value = answers[key] as { id: string } | null | undefined;
    return {
      title: t("automation_rules.recipe.project"),
      shortcut: "mod-enter",
      validate: () => (value?.id ? undefined : t("automation_rules.recipe.project_required")),
      content: (
        <ThingPicker
          isSingle
          label={t("automation_rules.recipe.project")}
          isLabelHidden
          placeholder={t("automation_rules.where.pick_project")}
          things={getThings("project")}
          value={value?.id ? [value.id] : []}
          onChange={([id]) => answer(key, id ? { id } : null)}
        />
      ),
    };
  };

  const askClock = (key: string): TQuestion => ({
    title: t("automation_rules.recipe.clock"),
    shortcut: "mod-enter",
    content: (
      <div className="@container">
        <ClockFields
          value={(answers[key] as TRuleClock | null) ?? DEFAULT_CLOCK}
          onChange={(clock) => answer(key, clock)}
        />
      </div>
    ),
  });

  const pickWhere = (value: string) => {
    setWhere(value);
    setHasChanges(true);
  };

  const askWhere = (): TQuestion => {
    const projects = getOwn(getThings("project"));
    const hasMany = projects.length > MAX_SHOWN_PROJECTS;
    const isEverywhere = where === EVERYWHERE;
    return {
      title: t("automation_rules.recipe.where"),
      shortcut: "mod-enter",
      validate: () => (where ? undefined : t("automation_rules.recipe.project_required")),
      content: (
        <div className="flex flex-col gap-4">
          {(isAdmin || !hasMany) && (
            <WizardChoices
              options={[
                ...(isAdmin
                  ? [
                      {
                        value: EVERYWHERE,
                        label: t("automation_rules.where.everywhere"),
                        description: t("automation_rules.where.everywhere_description"),
                      },
                    ]
                  : []),
                ...(hasMany
                  ? [{ value: ONE_PROJECT, label: t("automation_rules.recipe.one_project") }]
                  : projects.map(({ id, name }) => ({ value: id, label: name }))),
              ]}
              value={hasMany && !isEverywhere ? ONE_PROJECT : where}
              onChange={(value) => pickWhere(value === ONE_PROJECT ? "" : value)}
            />
          )}
          {hasMany && !isEverywhere && (
            <ThingPicker
              isSingle
              label={t("automation_rules.where.project")}
              placeholder={t("automation_rules.where.pick_project")}
              things={projects}
              value={where ? [where] : []}
              onChange={([id]) => pickWhere(id ?? "")}
            />
          )}
        </div>
      ),
    };
  };

  const questions: Record<string, ((key: string) => TQuestion) | undefined> = {
    days: (key) => askNumber(key, MAX_DAYS),
    minutes: (key) => askNumber(key, HOURS_IN_DAY, MINUTES_IN_HOUR),
    people: askPeople,
    person: askPeople,
    subject: askText,
    text: askText,
    project: askProject,
    clock: askClock,
  };
  // A module can bring a blank this wizard has no question for. That one is filled in in the builder.
  const canFinishHere = recipe.blanks.every(({ key }) => questions[key]);
  const next = canFinishHere ? picked : "off";

  const content = fillRecipe(
    recipe,
    { is_everywhere: where === EVERYWHERE, project_ids: where === EVERYWHERE || !where ? [] : [where] },
    answers,
    t
  );

  const steps: TWizardStep[] = [
    // In the settings of a project, whoever runs it can only make rules for that one
    ...(isAdmin || !projectId ? [{ id: "where", ...askWhere() }] : []),
    ...recipe.blanks.flatMap(({ key }) => {
      const question = questions[key]?.(key);
      return question ? [{ id: key, ...question }] : [];
    }),
    {
      id: "ready",
      title: t("automation_rules.recipe.ready"),
      description: t("automation_rules.recipe.ready_description"),
      shortcut: "mod-enter",
      content: (
        <div className="flex flex-col gap-6">
          <div className="rounded-lg border border-subtle bg-layer-2 p-4">
            <RuleSentence content={content} writer={writer} about={recipe.about} />
          </div>
          <WizardChoices
            options={[
              ...(canFinishHere ? [{ value: "on", label: t("automation_rules.recipe.turn_on") }] : []),
              {
                value: "off",
                label: t("automation_rules.recipe.save_off"),
                description: t("automation_rules.recipe.save_off_description"),
              },
            ]}
            value={next}
            onChange={setPicked}
          />
        </div>
      ),
    },
  ];

  const openRule = (rule: TAutomationRuleDetail | undefined) => {
    onClose();
    if (rule) router.push(getBuilderPath(workspaceSlug, rule.id));
  };

  const handleSubmit = async () => {
    const isOn = next === "on";
    try {
      const rule = await rulesService.create(workspaceSlug, { ...content, ...(isOn ? { state: "on" as const } : {}) });
      setSaved(rule);
      await refresh();
      if (!isOn) openRule(rule);
      return undefined;
    } catch (error) {
      return {
        message: getErrorMessage(error, t("client_portal.common.try_again")),
        stepId: error instanceof RuleError && error.part === "where" ? "where" : undefined,
      };
    }
  };

  const isOn = saved?.state === "on";
  const startText = t(`automation_rules.${settings?.is_paused ? "toast.all_paused" : "recipe.done_description"}`);

  return (
    <Wizard
      isOpen={isOpen}
      title={projectId && !isAdmin ? `${title}, ${getProjectById(projectId)?.name ?? ""}` : title}
      steps={steps}
      submitLabel={t(`automation_rules.recipe.${next === "on" ? "turn_on" : "save_off"}`)}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={hasChanges}
      done={{
        title: t(`automation_rules.recipe.${isOn ? "done" : "saved"}`),
        description: isOn ? startText : t("automation_rules.recipe.saved_description"),
        primaryAction: { label: t("automation_rules.recipe.open"), onClick: () => openRule(saved) },
        secondaryAction: { label: t("automation_rules.recipe.again"), onClick: onClose },
      }}
    />
  );
});

/** Sets up a ready-made rule, one question for every blank. */
export function RecipeWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <RecipeSteps key={run} {...props} onRestart={restart} />;
}
