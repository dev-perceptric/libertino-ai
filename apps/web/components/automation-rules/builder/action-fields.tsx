/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type {
  TAskUpdateAction,
  TCommentAction,
  TEmailClientAction,
  TFinishBudgetAction,
  TMakeWorkItemAction,
  TRuleAction,
  TRuleWord,
  TTellAction,
} from "@plane/types";
// hooks
import { useLabel } from "@/hooks/store/use-label";
// local imports
import { MAX_SUBJECT, MAX_TEXT, MAX_WORK_ITEM_NAME, PRIORITIES } from "../content";
import { PeoplePicker, ThingPicker } from "../pickers";
import { useRuleThings } from "../rule-things";
import { ChangeFields } from "./change-fields";
import { DayField } from "./day-field";
import { useRuleEditor } from "./editor-context";
import { MessageField } from "./message-field";

/** Stands for "the project it's about" between the projects someone can pick. */
const SAME_PROJECT = "same";
const REQUEST_FINISHED = "request.finished";
const CLIENT_ABOUTS = new Set(["client", "client_contact"]);
const BUDGET = "budget";

export type TActionProps<TAction extends TRuleAction> = {
  action: TAction;
  onChange: (action: TAction) => void;
  words: TRuleWord[];
  /** What's missing in this step, by code */
  errorOf: (code: string) => string | undefined;
};

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-body-xs-regular text-tertiary">{children}</p>;
}

const TellFields = observer(function TellFields(props: TActionProps<TTellAction>) {
  const { action, onChange, words, errorOf } = props;
  // hooks
  const { t } = useTranslation();
  const { offer } = useRuleEditor();

  return (
    <>
      <PeoplePicker
        label={t("automation_rules.then_card.people")}
        roles={offer?.roles ?? []}
        value={action.people}
        onChange={(people) => onChange({ ...action, people })}
        error={errorOf("person")}
      />
      <MessageField
        label={t("automation_rules.then_card.message")}
        words={words}
        maxLength={MAX_TEXT}
        value={action.text}
        onChange={(text) => onChange({ ...action, text })}
        error={errorOf("text")}
      />
      <CheckboxField
        size="lg"
        label={t("automation_rules.then_card.by_email")}
        checked={action.by_email}
        onCheckedChange={(by_email) => onChange({ ...action, by_email })}
      />
    </>
  );
});

const EmailClientFields = observer(function EmailClientFields(props: TActionProps<TEmailClientAction>) {
  const { action, onChange, words, errorOf } = props;
  // hooks
  const { t } = useTranslation();
  const { content } = useRuleEditor();

  return (
    <>
      <Hint>{t("automation_rules.then_card.client_note")}</Hint>
      {content.trigger.key === REQUEST_FINISHED && <Hint>{t("automation_rules.then_card.request_finished_note")}</Hint>}
      <MessageField
        isOneLine
        isForClient
        label={t("automation_rules.then_card.subject")}
        words={words}
        maxLength={MAX_SUBJECT}
        value={action.subject}
        onChange={(subject) => onChange({ ...action, subject })}
        error={errorOf("subject")}
      />
      <MessageField
        isForClient
        label={t("automation_rules.then_card.message")}
        words={words}
        maxLength={MAX_TEXT}
        value={action.text}
        onChange={(text) => onChange({ ...action, text })}
        error={errorOf("text")}
      />
    </>
  );
});

const MakeWorkItemFields = observer(function MakeWorkItemFields(props: TActionProps<TMakeWorkItemAction>) {
  const { action, onChange, words, errorOf } = props;
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug, projectId, getThings, writer } = useRuleThings();
  const { offer, about } = useRuleEditor();
  const { getProjectLabels, fetchProjectLabels } = useLabel();
  // derived values
  const { project } = action;
  const pickedId = project && "id" in project ? project.id : undefined;
  const targetId = pickedId ?? (project ? projectId : undefined);
  const isAboutClient = CLIENT_ABOUTS.has(about ?? "");
  const sameLabel = t(`automation_rules.then_card.${isAboutClient ? "client_project" : "same_project"}`);

  useSWR(targetId ? `AUTOMATION_RULE_LABELS_${workspaceSlug}_${targetId}` : null, () =>
    fetchProjectLabels(workspaceSlug, targetId ?? "")
  );

  const pickProject = (id: string | undefined) => {
    const picked = id ? { id } : null;
    // Labels belong to a project
    onChange({ ...action, project: id === SAME_PROJECT ? { same: true } : picked, labels: [] });
  };

  return (
    <>
      <ThingPicker
        isSingle
        label={t("automation_rules.then_card.project")}
        placeholder={t("automation_rules.where.pick_project")}
        things={[...(about ? [{ id: SAME_PROJECT, name: sameLabel }] : []), ...getThings("project")]}
        value={project ? [pickedId ?? SAME_PROJECT] : []}
        onChange={([id]) => pickProject(id)}
        error={errorOf("project")}
      />
      <MessageField
        isOneLine
        label={t("automation_rules.then_card.work_item_name")}
        words={words}
        maxLength={MAX_WORK_ITEM_NAME}
        value={action.name}
        onChange={(name) => onChange({ ...action, name })}
        error={errorOf("text")}
      />
      <MessageField
        label={t("automation_rules.then_card.work_item_text")}
        words={words}
        maxLength={MAX_TEXT}
        value={action.text ?? ""}
        onChange={(text) => onChange({ ...action, text })}
      />
      <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
        <PeoplePicker
          label={writer.field("person")}
          placeholder={t("automation_rules.then_card.nobody")}
          roles={offer?.roles ?? []}
          value={action.people ?? []}
          onChange={(people) => onChange({ ...action, people })}
          error={errorOf("person")}
        />
        <SelectField
          size="lg"
          label={writer.field("priority")}
          options={PRIORITIES.map((priority) => ({ value: priority, label: writer.value("priority", priority) }))}
          value={action.priority ?? "none"}
          onValueChange={(priority) => priority && onChange({ ...action, priority })}
        />
        <DayField
          canBeEmpty
          hasDueDate={Boolean(about) && !isAboutClient && about !== BUDGET}
          label={writer.field("due_date")}
          value={action.due_date}
          onChange={(due_date) => onChange({ ...action, due_date })}
        />
        {targetId && (
          <ThingPicker
            label={writer.field("label")}
            placeholder={t("automation_rules.then_card.no_labels")}
            things={(getProjectLabels(targetId) ?? []).map(({ id, name }) => ({ id, name }))}
            value={action.labels ?? []}
            onChange={(labels) => onChange({ ...action, labels })}
            error={errorOf("label")}
          />
        )}
      </div>
    </>
  );
});

const CommentFields = observer(function CommentFields(props: TActionProps<TCommentAction>) {
  const { action, onChange, words, errorOf } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <>
      <SelectField
        size="lg"
        label={t("automation_rules.then_card.comment_for")}
        options={[
          { value: "team", label: t("automation_rules.then_card.comment_team") },
          { value: "client", label: t("automation_rules.then_card.comment_client") },
        ]}
        value={action.for_client ? "client" : "team"}
        onValueChange={(who) => onChange({ ...action, for_client: who === "client" })}
      />
      <MessageField
        isForClient={action.for_client}
        label={t("automation_rules.then_card.message")}
        words={words}
        maxLength={MAX_TEXT}
        value={action.text}
        onChange={(text) => onChange({ ...action, text })}
        error={errorOf("text")}
      />
    </>
  );
});

function AskUpdateFields(_props: TActionProps<TAskUpdateAction>) {
  // plane hooks
  const { t } = useTranslation();

  return <Hint>{t("automation_rules.then_card.ask_update_note")}</Hint>;
}

function FinishBudgetFields(_props: TActionProps<TFinishBudgetAction>) {
  // plane hooks
  const { t } = useTranslation();

  return <Hint>{t("automation_rules.then_card.finish_budget_note")}</Hint>;
}

const FIELDS: { [TKind in TRuleAction["do"]]: React.ComponentType<TActionProps<Extract<TRuleAction, { do: TKind }>>> } =
  {
    tell: TellFields,
    email_client: EmailClientFields,
    change: ChangeFields,
    make_work_item: MakeWorkItemFields,
    comment: CommentFields,
    ask_update: AskUpdateFields,
    finish_budget: FinishBudgetFields,
  };

/** What a step needs to know. */
export function ActionFields(props: TActionProps<TRuleAction>) {
  // The fields and the action come from the same kind, which TypeScript can't follow across the lookup
  const Fields = FIELDS[props.action.do] as React.ComponentType<TActionProps<TRuleAction>>;
  return <Fields {...props} />;
}
