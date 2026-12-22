/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type {
  TClientFile,
  TPortalItemDetail,
  TPortalRequestType,
  TRequestAnswerValue,
  TRequestQuestion,
} from "@plane/types";
import { cn, getDate, renderFormattedPayloadDate } from "@plane/utils";
// local imports
import { ClientFilePicker } from "../common/file-picker";
import { useQuestionLabel } from "../common/use-question-label";
import { portalService, usePortal } from "./context";

type TPickedFile = Pick<TClientFile, "id" | "name" | "size">;
export type TDraftAnswer = string | TPickedFile[];

type Props = {
  requestType: Pick<TPortalRequestType, "questions">;
  initialName?: string;
  initialAnswers?: Record<string, TDraftAnswer>;
  submitLabel: string;
  onSubmit: (data: { name: string; answers: Record<string, TRequestAnswerValue> }) => Promise<unknown>;
  onCancel: () => void;
};

export const getDraftAnswers = (item: TPortalItemDetail): Record<string, TDraftAnswer> =>
  Object.fromEntries(item.answers.map((answer) => [answer.id, answer.value]));

export const isBlankAnswer = (answer: TDraftAnswer | undefined) =>
  typeof answer === "string" ? !answer.trim() : !answer?.length;

/** The answers the way the API takes them, with files by id. */
export const getAnswerValues = (
  questions: Pick<TRequestQuestion, "id">[],
  answers: Record<string, TDraftAnswer>
): Record<string, TRequestAnswerValue> =>
  Object.fromEntries(
    questions.map(({ id }) => {
      const value = answers[id] ?? "";
      return [id, typeof value === "string" ? value : value.map((file) => file.id)];
    })
  );

/** The title and the agency's own questions on one page, to change a request nobody picked up yet. */
export function PortalRequestForm(props: Props) {
  const { requestType, initialName = "", initialAnswers = {}, submitLabel, onSubmit, onCancel } = props;
  // states
  const [name, setName] = useState(initialName);
  const [answers, setAnswers] = useState(initialAnswers);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // hooks
  const { slug, portal } = usePortal();
  const { t } = useTranslation();
  const getLabel = useQuestionLabel();

  const setAnswer = (id: string, value: TDraftAnswer) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    setErrors((current) => ({ ...current, [id]: "" }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = t("client_portal.request.title_required");
    for (const question of requestType.questions) {
      if (question.required && isBlankAnswer(answers[question.id]))
        newErrors[question.id] = t("client_portal.request.answer_required");
    }
    setErrors(newErrors);
    const firstError = Object.keys(newErrors)[0];
    if (firstError) {
      document.getElementById(`request-field-${firstError}`)?.scrollIntoView({ block: "center" });
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        name: name.trim(),
        answers: getAnswerValues(requestType.questions, answers),
      });
    } catch (error) {
      const { error: message, field } = (error ?? {}) as { error?: string; field?: string };
      if (field && message) setErrors({ [field]: message });
      setToast({
        type: "error",
        title: t("client_portal.request.not_sent"),
        message: message ?? t("client_portal.common.try_again"),
      });
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-6">
      <div id="request-field-name">
        <InputField
          size="xl"
          orientation="vertical"
          name="name"
          label={t("client_portal.request.title_label")}
          description={t("client_portal.request.title_description")}
          required
          maxLength={255}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setErrors((current) => ({ ...current, name: "" }));
          }}
          error={errors.name || undefined}
        />
      </div>
      {requestType.questions.map((question) => {
        const { id, type, required, options } = question;
        const label = getLabel(question);
        const value = answers[id];
        const text = typeof value === "string" ? value : "";
        const error = errors[id] || undefined;

        return (
          <div key={id} id={`request-field-${id}`}>
            {type === "short_text" && (
              <InputField
                size="xl"
                orientation="vertical"
                name={id}
                label={label}
                required={required}
                maxLength={255}
                value={text}
                onChange={(e) => setAnswer(id, e.target.value)}
                error={error}
              />
            )}
            {type === "long_text" && (
              <TextAreaField
                size="xl"
                name={id}
                label={label}
                required={required}
                autoResize
                maxRows={16}
                rows={4}
                maxLength={10000}
                value={text}
                onChange={(e) => setAnswer(id, e.target.value)}
                error={error}
              />
            )}
            {type === "choice" && (
              <SelectField
                size="xl"
                name={id}
                label={label}
                required={required}
                placeholder={t("client_portal.request.pick_one")}
                options={options.map((option) => ({ value: option, label: option }))}
                value={text || null}
                onValueChange={(option) => setAnswer(id, option ?? "")}
                error={error}
              />
            )}
            {(type === "date" || type === "file") && (
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 text-body-sm-medium text-primary">
                  {label}
                  {required && <span className="text-danger-primary"> *</span>}
                </legend>
                {type === "date" ? (
                  <DateSelect
                    variant="select-md"
                    className="w-full max-w-none"
                    value={getDate(text) ?? null}
                    onChange={(date) => setAnswer(id, date ? (renderFormattedPayloadDate(date) ?? "") : "")}
                    placeholder={t("client_portal.request.pick_date")}
                    icon={<CalendarOutline />}
                    clearable
                    clearLabel={t("client_portal.common.clear")}
                  />
                ) : (
                  <ClientFilePicker
                    aria-label={label}
                    value={Array.isArray(value) ? value : []}
                    onChange={(update) => {
                      setAnswers((current) => {
                        const files = current[id];
                        return { ...current, [id]: update(Array.isArray(files) ? files : []) };
                      });
                      setErrors((current) => ({ ...current, [id]: "" }));
                    }}
                    uploadFile={(file) => portalService.uploadFile(slug, file)}
                    fileSizeLimit={portal.file_size_limit}
                    onUploadingChange={(isUploading) =>
                      setUploading((current) =>
                        isUploading ? [...current, id] : current.filter((questionId) => questionId !== id)
                      )
                    }
                  />
                )}
                {error && (
                  <p role="alert" className="text-caption-md-regular text-danger-primary">
                    {error}
                  </p>
                )}
              </fieldset>
            )}
          </div>
        );
      })}
      <div className={cn("flex items-center justify-end gap-2 border-t border-subtle pt-4")}>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onCancel}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={submitLabel}
          loading={isSubmitting}
          disabled={uploading.length > 0}
        />
      </div>
    </form>
  );
}
