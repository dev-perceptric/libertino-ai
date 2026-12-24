/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { setToast } from "@plane/blocks/toast";
import type { TWizardError, TWizardStep } from "@plane/blocks/wizard";
import { Wizard, WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TDealStart, TDealStartAnswer, TProjectBuild } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { MemberSelect } from "@/components/dropdowns/member/member-select";
import { useOpenProposal } from "@/components/proposals/team/use-open-proposal";
import { BuildProgress } from "@/components/project-templates/build-progress";
import {
  ProjectNameField,
  StartDateField,
  StepGroup,
  useProjectNameCheck,
} from "@/components/project-templates/step-fields";
import { RolesField, TemplateChoices } from "@/components/project-templates/template-steps";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useDeal, useReloadDeals, useStartChoices } from "@/hooks/use-deals";
import { useProjectBuild, useProjectTemplates } from "@/hooks/use-project-templates";
import { useTeam } from "@/hooks/use-team";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";
// local imports
import { useDealMoney } from "../helper";
import { winWizard } from "../opener";

const dealService = new DealService();

const NEW_PROJECT = "new";
const FROM_TEMPLATE = "template";

/** What someone filled in. Anything that's missing is still what the server suggested. */
type TAnswers = {
  place?: string;
  templateId?: string;
  projectName?: string;
  roles?: Record<string, string | null>;
  leadId?: string | null;
  startsOn?: string;
  isFirstByDay?: boolean;
  contactIds?: readonly string[];
};

/** The answer of the server as a build, which is done already when there was no template. */
const toBuild = (answer: TDealStartAnswer): TProjectBuild => ({
  done: 0,
  total: 0,
  error: null,
  field: null,
  ...("job_id" in answer
    ? { id: answer.job_id, state: "waiting", project_id: null }
    : { id: answer.id, state: "done", project_id: answer.project?.id ?? null }),
});

type Props = { workspaceSlug: string; deal: { id: string; name: string; isWon?: boolean }; isOpen: boolean };

const WinSteps = observer(function WinSteps(props: Props) {
  const { workspaceSlug, deal, isOpen } = props;
  // states
  const [answers, setAnswers] = useState<TAnswers>({});
  const [isMarking, setIsMarking] = useState(false);
  // hooks
  const { data: choices, error, mutate } = useStartChoices(workspaceSlug, deal.id, answers.startsOn, isOpen);
  const { data: detail } = useDeal(workspaceSlug, deal.id);
  const { data: templates } = useProjectTemplates(workspaceSlug, false, isOpen);
  const { progress, run, openProject } = useProjectBuild(workspaceSlug, isOpen);
  const checkName = useProjectNameCheck();
  const team = useTeam();
  const reload = useReloadDeals();
  const { ask, dialog } = useOpenProposal();
  const formatMoney = useDealMoney();
  const formatDay = useDay();
  const { t } = useTranslation();
  // derived values
  const change = (data: TAnswers): void => setAnswers((current) => ({ ...current, ...data }));
  const place = answers.place ?? choices?.project_id ?? undefined;
  const project = choices?.projects.find(({ id }) => id === place);
  const template = place === FROM_TEMPLATE ? templates?.find(({ id }) => id === answers.templateId) : undefined;
  const projectName = answers.projectName ?? choices?.project_name ?? "";
  const startsOn = answers.startsOn ?? choices?.starts_on ?? "";
  // The people of an existing project stay as they are, until someone picks another lead
  const leadId = answers.leadId === undefined && !project ? choices?.lead_id : answers.leadId;
  // While another day loads, the amounts are still those of the last one
  const firstMonth = choices?.first_month?.starts_on === startsOn ? choices.first_month : null;
  const isFirstByDay = answers.isFirstByDay ?? choices?.is_first_by_day ?? false;
  const contactIds = answers.contactIds ?? choices?.contacts.filter(({ is_main }) => is_main).map(({ id }) => id) ?? [];
  const clientName = detail?.client.name ?? "";
  const currency = detail?.currency ?? "USD";

  const handleMark = async (): Promise<void> => {
    setIsMarking(true);
    try {
      const isWon = await ask(clientName, (closes) => dealService.win(workspaceSlug, deal.id, null, closes));
      if (!isWon) {
        setIsMarking(false);
        return;
      }
      setToast({
        type: "success",
        title: t("deals.win.done", { deal: deal.name }),
        message: t("deals.win.only_mark_hint"),
      });
      winWizard.close();
    } catch (markError) {
      showTimeError(t("deals.win.failed_title"), markError, t("deals.win.failed"));
    }
    void reload();
    setIsMarking(false);
  };

  const getStart = (): TDealStart => ({
    starts_on: startsOn,
    ...(project
      ? { project_id: project.id }
      : { project_name: projectName.trim(), ...(template ? { template_id: template.id, roles: answers.roles } : {}) }),
    ...(leadId ? { lead_id: leadId } : {}),
    is_first_by_day: Boolean(firstMonth && isFirstByDay),
    contact_ids: [...contactIds],
  });

  const handleSubmit = async (): Promise<TWizardError | undefined> => {
    // The words of the server say more than "it didn't work"
    let refusal: string | undefined;
    const failure = await run({
      name: project?.name ?? projectName.trim(),
      start: async () => {
        const start = getStart();
        try {
          const answer = await (deal.isWon
            ? dealService.start(workspaceSlug, deal.id, start)
            : ask(clientName, (closes) => dealService.win(workspaceSlug, deal.id, start, closes)));
          if (!answer) throw { error: t("proposals.win.open_title") } satisfies TAnswerError;
          return toBuild(answer);
        } catch (startError) {
          refusal = (startError as TAnswerError).error ?? t(deal.isWon ? "deals.win.not_started" : "deals.win.failed");
          throw startError;
        }
      },
    });
    void reload();
    return failure && { stepId: failure.stepId, message: refusal ?? failure.message };
  };

  const loadingStep: TWizardStep = {
    id: "loading",
    title: t("deals.win.project_question"),
    isBusy: true,
    content: error ? (
      <div className="flex flex-col gap-3">
        {error.error && <p className="text-body-sm-regular text-secondary">{error.error}</p>}
        <PortalLoadError onRetry={() => void mutate()} />
      </div>
    ) : (
      <PortalListLoader />
    ),
  };

  const getSteps = (): TWizardStep[] => {
    if (!choices) return [loadingStep];
    const seesWork = choices.client_sees_new_work ? t("deals.win.client_sees", { client: clientName }) : undefined;
    return [
      {
        // The names are those of the server, so an error finds its question
        id: "project_id",
        title: t("deals.win.project_question"),
        description: choices.has_services ? undefined : t("deals.win.no_services"),
        validate: () => (place ? undefined : t("deals.win.pick_project")),
        aside: !deal.isWon && (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("deals.win.only_mark")}
              loading={isMarking}
              onClick={() => void handleMark()}
            />
            <span className="text-body-xs-regular text-tertiary">{t("deals.win.only_mark_hint")}</span>
          </span>
        ),
        content: (
          <WizardChoices
            options={[
              { value: NEW_PROJECT, label: t("deals.win.new_project"), description: seesWork },
              ...(templates?.length
                ? [{ value: FROM_TEMPLATE, label: t("deals.win.from_template"), description: seesWork }]
                : []),
              ...choices.projects.map(({ id, name, is_clients }) => ({
                value: id,
                label: name,
                description: is_clients ? t("deals.win.their_project", { client: clientName }) : seesWork,
              })),
            ]}
            value={place}
            onChange={(value) => change({ place: value, leadId: undefined })}
          />
        ),
      },
      ...(place === FROM_TEMPLATE && templates
        ? [
            {
              id: "template_id",
              title: t("deals.win.template_question"),
              validate: () => (template ? undefined : t("deals.win.pick_template")),
              content: (
                <TemplateChoices
                  templates={templates}
                  hasEmpty={false}
                  value={answers.templateId}
                  onChange={(templateId) => change({ templateId, roles: {} })}
                />
              ),
            },
          ]
        : []),
      ...(project
        ? []
        : [
            {
              id: "project_name",
              title: t("project_templates.new.name_question"),
              shortcut: "enter" as const,
              validate: () => checkName(projectName),
              content: <ProjectNameField value={projectName} onChange={(value) => change({ projectName: value })} />,
            },
          ]),
      ...(template?.roles.length
        ? [
            {
              id: "roles",
              title: t("project_templates.new.roles_question"),
              description: t("project_templates.new.roles_description"),
              content: (
                <RolesField
                  roles={template.roles}
                  value={answers.roles ?? {}}
                  onChange={(roles) => change({ roles })}
                />
              ),
            },
          ]
        : []),
      ...(!project || project.can_set_lead
        ? [
            {
              id: "lead_id",
              title: t("deals.win.lead_question"),
              description: project ? t("deals.win.lead_keeps") : undefined,
              content: (
                <StepGroup>
                  <MemberSelect
                    variant="select-md"
                    className="w-full max-w-80"
                    memberIds={team.map(({ id }) => id)}
                    value={leadId ?? null}
                    onChange={(id) => change({ leadId: id || null })}
                    placeholder={t("deals.win.same_lead")}
                    clearable={Boolean(project)}
                    clearLabel={t("deals.win.same_lead")}
                  />
                </StepGroup>
              ),
            },
          ]
        : []),
      {
        id: "starts_on",
        title: t("deals.win.start_question"),
        content: choices.is_first_day_fixed ? (
          <p className="text-body-md-regular text-secondary">
            {t("deals.win.first_day_fixed", { date: formatDay(startsOn) })}
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            <StartDateField value={startsOn} onChange={(day) => change({ startsOn: day })} />
            {firstMonth && (
              <RadioGroupField
                size="lg"
                density="comfortable"
                name="first_month"
                label={t("deals.win.first_month")}
                description={t("deals.win.first_month_days", { days: firstMonth.days, all: firstMonth.of_days })}
                value={isFirstByDay ? "by_day" : "full"}
                onValueChange={(value) => change({ isFirstByDay: value === "by_day" })}
              >
                <RadioGroupFieldOption
                  value="full"
                  label={t("deals.win.first_month_full", { amount: formatMoney(firstMonth.full, currency) })}
                />
                <RadioGroupFieldOption
                  value="by_day"
                  label={t("deals.win.first_month_by_day", { amount: formatMoney(firstMonth.by_day, currency) })}
                />
              </RadioGroupField>
            )}
          </div>
        ),
      },
      ...(choices.contacts.length
        ? [
            {
              id: "contact_ids",
              title: t("deals.win.invite_question"),
              description: t("deals.win.invite_hint"),
              content: (
                <StepGroup className="flex flex-col gap-3">
                  {choices.contacts.map(({ id, name, email }) => (
                    <CheckboxField
                      key={id}
                      size="lg"
                      label={name || email}
                      description={name ? email : undefined}
                      checked={contactIds.includes(id)}
                      onCheckedChange={(checked) =>
                        change({ contactIds: checked ? [...contactIds, id] : contactIds.filter((one) => one !== id) })
                      }
                    />
                  ))}
                </StepGroup>
              ),
            },
          ]
        : []),
    ];
  };

  return (
    <>
      <Wizard
        isOpen={isOpen}
        title={t(deal.isWon ? "deals.win.start_title" : "deals.win.title", { deal: deal.name })}
        steps={getSteps()}
        submitLabel={t("deals.steps.start_work")}
        onSubmit={handleSubmit}
        onClose={winWizard.close}
        hasChanges={Object.keys(answers).length > 0}
        wait={progress && <BuildProgress {...progress} />}
        done={{
          title: t(deal.isWon ? "deals.win.started" : "deals.win.done", { deal: deal.name }),
          description: startsOn ? t("deals.win.ready", { date: formatDay(startsOn) }) : undefined,
          primaryAction: {
            label: t("project_templates.build.open"),
            onClick: () => {
              winWizard.close();
              openProject();
            },
          },
          secondaryAction: { label: t("close"), onClick: winWizard.close },
        }}
      />
      {dialog}
    </>
  );
});

/** Marks a deal as won and starts its work in one go. For a deal that's won already, only the second part. */
export function WinWizard(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { value, isOpen, run } = winWizard.useOpened();

  return value ? <WinSteps key={run} workspaceSlug={workspaceSlug} deal={value} isOpen={isOpen} /> : null;
}
