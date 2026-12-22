/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
import { v4 as uuidv4 } from "uuid";
// plane imports
import { Button } from "@makeplane/propel/components/button";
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
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { AddOutline, ChevronDownOutline, ChevronUpOutline, DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRequestQuestion, TRequestQuestionType, TRequestType } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

const QUESTION_TYPES: TRequestQuestionType[] = ["short_text", "long_text", "choice", "date", "file"];
const ANY_PROJECT = "any";
const MAX_QUESTIONS = 30;

/** Choices stay as typed text while editing, one per line. */
type TDraftQuestion = Omit<TRequestQuestion, "options"> & { options: string };

type Props = {
  workspaceSlug: string;
  /** Set when changing an existing request type. */
  requestType?: TRequestType;
  onClose: () => void;
  onSaved: () => void;
};

const getChoices = (options: string) =>
  options
    .split("\n")
    .map((option) => option.trim())
    .filter(Boolean);

type QuestionProps = {
  question: TDraftQuestion;
  index: number;
  count: number;
  error?: string;
  onChange: (changes: Partial<TDraftQuestion>) => void;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
};

function QuestionEditor(props: QuestionProps) {
  const { question, index, count, error, onChange, onMove, onRemove } = props;
  // plane hooks
  const { t } = useTranslation();
  const number = index + 1;

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-subtle p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption-md-semibold text-tertiary">
          {t("client_portal.request_types.question", { number })}
        </span>
        <div className="flex items-center gap-1">
          <IconButton
            variant="ghost"
            size="sm"
            aria-label={t("client_portal.request_types.move_up", { number })}
            icon={<Icon icon={ChevronUpOutline} />}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          />
          <IconButton
            variant="ghost"
            size="sm"
            aria-label={t("client_portal.request_types.move_down", { number })}
            icon={<Icon icon={ChevronDownOutline} />}
            disabled={number === count}
            onClick={() => onMove(1)}
          />
          <IconButton
            variant="ghost"
            size="sm"
            aria-label={t("client_portal.request_types.remove_question", { number })}
            icon={<Icon icon={DeleteOutline} />}
            onClick={onRemove}
          />
        </div>
      </div>
      <InputField
        size="lg"
        orientation="vertical"
        aria-label={t("client_portal.request_types.question", { number })}
        placeholder={t("client_portal.request_types.question_placeholder")}
        maxLength={255}
        value={question.label}
        onChange={(e) => onChange({ label: e.target.value })}
        error={error}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SelectField<TRequestQuestionType>
          size="lg"
          width="fit"
          aria-label={t("client_portal.request_types.answer_type")}
          options={QUESTION_TYPES.map((type) => ({
            value: type,
            label: t(`client_portal.request_types.types.${type}`),
          }))}
          value={question.type}
          onValueChange={(type) => {
            if (type) onChange({ type });
          }}
        />
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("client_portal.request_types.required")}
          checked={question.required}
          onCheckedChange={(required) => onChange({ required })}
        />
      </div>
      {question.type === "choice" && (
        <TextAreaField
          size="lg"
          label={t("client_portal.request_types.choices")}
          description={t("client_portal.request_types.choices_description")}
          autoResize
          rows={3}
          maxRows={8}
          value={question.options}
          onChange={(e) => onChange({ options: e.target.value })}
        />
      )}
    </li>
  );
}

const RequestTypeForm = observer(function RequestTypeForm(props: Props) {
  const { workspaceSlug, requestType, onClose, onSaved } = props;
  // states
  const [name, setName] = useState(requestType?.name ?? "");
  const [description, setDescription] = useState(requestType?.description ?? "");
  const [projectId, setProjectId] = useState(requestType?.project_id ?? ANY_PROJECT);
  const [questions, setQuestions] = useState<TDraftQuestion[]>(
    () => requestType?.questions.map((question) => ({ ...question, options: question.options.join("\n") })) ?? []
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // store hooks
  const { joinedProjectIds, getProjectById } = useProject();
  // plane hooks
  const { t } = useTranslation();
  // A type can belong to a project this admin isn't in
  const projectIds =
    projectId === ANY_PROJECT || joinedProjectIds.includes(projectId)
      ? joinedProjectIds
      : [...joinedProjectIds, projectId];

  const changeQuestion = (id: string, changes: Partial<TDraftQuestion>) => {
    setQuestions((current) =>
      current.map((question) => (question.id === id ? Object.assign({}, question, changes) : question))
    );
    setErrors((current) => ({ ...current, [id]: "" }));
  };

  const moveQuestion = (index: number, step: -1 | 1) =>
    setQuestions((current) => {
      const moved = [...current];
      [moved[index], moved[index + step]] = [moved[index + step], moved[index]];
      return moved;
    });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = t("client_portal.request_types.name_required");
    for (const question of questions) {
      if (!question.label.trim()) newErrors[question.id] = t("client_portal.request_types.question_required");
      else if (question.type === "choice" && getChoices(question.options).length < 2)
        newErrors[question.id] = t("client_portal.request_types.choices_required");
    }
    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      await clientsService.saveRequestType(
        workspaceSlug,
        {
          name: name.trim(),
          description: description.trim(),
          project_id: projectId === ANY_PROJECT ? null : projectId,
          questions: questions.map(({ id, label, type, required, options }) => ({
            id,
            label: label.trim(),
            type,
            required,
            options: type === "choice" ? getChoices(options) : [],
          })),
        },
        requestType?.id
      );
      onSaved();
    } catch (error) {
      showErrorToast(t("client_portal.request_types.not_saved"), error, t("client_portal.common.try_again"));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>
              {requestType ? t("client_portal.request_types.edit") : t("client_portal.request_types.add")}
            </DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              label={t("client_portal.request_types.name")}
              placeholder={t("client_portal.request_types.name_placeholder")}
              required
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((current) => ({ ...current, name: "" }));
              }}
              error={errors.name || undefined}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="description"
              label={t("client_portal.request_types.description")}
              placeholder={t("client_portal.request_types.description_placeholder")}
              maxLength={255}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <SelectField
              size="lg"
              label={t("client_portal.request_types.project")}
              description={t("client_portal.request_types.project_description")}
              options={[
                { value: ANY_PROJECT, label: t("client_portal.request_types.any_project") },
                ...projectIds.map((id) => ({ value: id, label: getProjectById(id)?.name ?? "…" })),
              ]}
              value={projectId}
              onValueChange={(value) => setProjectId(value ?? ANY_PROJECT)}
            />
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <h3 className="text-body-sm-medium text-primary">{t("client_portal.request_types.questions")}</h3>
                <p className="text-caption-md-regular text-tertiary">
                  {t("client_portal.request_types.questions_description")}
                </p>
              </div>
              {questions.length > 0 && (
                <ol className="flex flex-col gap-3">
                  {questions.map((question, index) => (
                    <QuestionEditor
                      key={question.id}
                      question={question}
                      index={index}
                      count={questions.length}
                      error={errors[question.id] || undefined}
                      onChange={(changes) => changeQuestion(question.id, changes)}
                      onMove={(step) => moveQuestion(index, step)}
                      onRemove={() => setQuestions((current) => current.filter((row) => row.id !== question.id))}
                    />
                  ))}
                </ol>
              )}
              <div>
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AddOutline} />}
                  label={t("client_portal.request_types.add_question")}
                  disabled={questions.length >= MAX_QUESTIONS}
                  onClick={() =>
                    setQuestions((current) => [
                      ...current,
                      { id: uuidv4(), label: "", type: "short_text", required: false, options: "" },
                    ])
                  }
                />
              </div>
            </div>
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={isSubmitting}
        />
      </DialogActions>
    </form>
  );
});

export function RequestTypeModal(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="lg">
        <RequestTypeForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
