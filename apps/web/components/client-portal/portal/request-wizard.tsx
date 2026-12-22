/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */
import { useState } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import type { TWizardStep } from "@plane/blocks/wizard";
import { Wizard, WizardChoices, WizardInput, WizardTextArea } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TRequestQuestion } from "@plane/types";
import { getDate, renderFormattedPayloadDate } from "@plane/utils";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { ClientFilePicker } from "../common/file-picker";
import { useQuestionLabel } from "../common/use-question-label";
import { portalService, usePortal } from "./context";
import type { TDraftAnswer } from "./request-form";
import { getAnswerValues, isBlankAnswer } from "./request-form";

/** Asks a client what they need, one question at a time. */
export function PortalRequestWizard() {
  // hooks
  const { slug, portal, getPath } = usePortal();
  const router = useAppRouter();
  const { mutate } = useSWRConfig();
  const { t } = useTranslation();
  const getLabel = useQuestionLabel();
  // Someone can be a client through two companies
  const companies = portal.companies.filter((row) => row.request_types.length > 0);
  // states
  const [companyId, setCompanyId] = useState(companies.length === 1 ? companies[0].id : undefined);
  const [requestTypeId, setRequestTypeId] = useState<string | undefined>();
  const [name, setName] = useState("");
  const [answers, setAnswers] = useState<Record<string, TDraftAnswer>>({});
  const [uploading, setUploading] = useState<string[]>([]);
  const [requestId, setRequestId] = useState<string | undefined>();
  // derived values
  const company = companies.find((row) => row.id === companyId);
  const requestTypes = company?.request_types ?? [];
  const requestType =
    requestTypes.length === 1 ? requestTypes[0] : requestTypes.find((row) => row.id === requestTypeId);

  const setAnswer = (id: string, value: TDraftAnswer) => setAnswers((current) => ({ ...current, [id]: value }));

  const getQuestionContent = (question: TRequestQuestion) => {
    const { id, type, options } = question;
    const value = answers[id];
    const text = typeof value === "string" ? value : "";

    switch (type) {
      case "long_text":
        return (
          <WizardTextArea name={id} maxLength={10000} value={text} onChange={(newText) => setAnswer(id, newText)} />
        );
      case "choice":
        return (
          <WizardChoices
            options={options.map((option) => ({ value: option, label: option }))}
            value={text || undefined}
            onChange={(option) => setAnswer(id, option)}
          />
        );
      case "date":
        return (
          <DateSelect
            variant="select-md"
            className="w-full max-w-80"
            value={getDate(text) ?? null}
            onChange={(date) => setAnswer(id, date ? (renderFormattedPayloadDate(date) ?? "") : "")}
            placeholder={t("client_portal.request.pick_date")}
            icon={<CalendarOutline />}
            clearable
            clearLabel={t("client_portal.common.clear")}
          />
        );
      case "file":
        return (
          <ClientFilePicker
            aria-label={getLabel(question)}
            value={Array.isArray(value) ? value : []}
            onChange={(update) =>
              setAnswers((current) => {
                const files = current[id];
                return { ...current, [id]: update(Array.isArray(files) ? files : []) };
              })
            }
            uploadFile={(file) => portalService.uploadFile(slug, file)}
            fileSizeLimit={portal.file_size_limit}
            onUploadingChange={(isUploading) =>
              setUploading((current) =>
                isUploading ? [...current, id] : current.filter((questionId) => questionId !== id)
              )
            }
          />
        );
      default:
        return <WizardInput name={id} maxLength={255} value={text} onChange={(newText) => setAnswer(id, newText)} />;
    }
  };

  const steps: TWizardStep[] = [];
  if (companies.length > 1)
    steps.push({
      id: "company",
      title: t("client_portal.request.company_question"),
      validate: () => (company ? undefined : t("client_portal.request.answer_required")),
      content: (
        <WizardChoices
          options={companies.map((row) => ({ value: row.id, label: row.name }))}
          value={companyId}
          onChange={(value) => {
            setCompanyId(value);
            if (value !== companyId) setRequestTypeId(undefined);
          }}
        />
      ),
    });
  if (requestTypes.length > 1)
    steps.push({
      id: "type",
      title: t("client_portal.request.pick_type"),
      description: t("client_portal.request.pick_type_description"),
      validate: () => (requestType ? undefined : t("client_portal.request.answer_required")),
      content: (
        <WizardChoices
          options={requestTypes.map((row) => ({ value: row.id, label: row.name, description: row.description }))}
          value={requestTypeId}
          onChange={setRequestTypeId}
        />
      ),
    });
  steps.push({
    id: "name",
    title: t("client_portal.request.title_question"),
    // With one type there's no list to read about it in
    description:
      requestTypes.length === 1 && requestType?.description
        ? requestType.description
        : t("client_portal.request.title_description"),
    shortcut: "enter",
    validate: () => (name.trim() ? undefined : t("client_portal.request.title_required")),
    content: <WizardInput name="name" maxLength={255} value={name} onChange={setName} />,
  });
  for (const question of requestType?.questions ?? []) {
    const isBlank = isBlankAnswer(answers[question.id]);
    steps.push({
      id: question.id,
      // "Files" is a fine label next to an answer, but not much of a question
      title: question.id === "general_files" ? t("client_portal.request.files_question") : getLabel(question),
      canSkip: !question.required && isBlank,
      isBusy: uploading.includes(question.id),
      shortcut: question.type === "short_text" ? "enter" : question.type === "long_text" ? "mod-enter" : undefined,
      validate: () => (question.required && isBlank ? t("client_portal.request.answer_required") : undefined),
      content: getQuestionContent(question),
    });
  }

  const handleSubmit = async () => {
    if (!company || !requestType) return { message: t("client_portal.common.try_again") };
    try {
      const item = await portalService.createRequest(slug, {
        company_id: company.id,
        request_type_id: requestType.id,
        name: name.trim(),
        answers: getAnswerValues(requestType.questions, answers),
      });
      setRequestId(item.id);
      void mutate(`PORTAL_ITEMS_${slug}_`);
      void mutate(`PORTAL_FILES_${slug}_`);
      return undefined;
    } catch (error) {
      const { error: message, field } = (error ?? {}) as { error?: string; field?: string };
      return { message: message ?? t("client_portal.common.try_again"), stepId: field };
    }
  };

  return (
    <Wizard
      isOpen
      title={requestType?.name || t("client_portal.request.new")}
      steps={steps}
      submitLabel={t("client_portal.request.send")}
      onSubmit={handleSubmit}
      onClose={() => router.push(getPath("requests"))}
      hasChanges={Boolean(name.trim()) || Object.values(answers).some((answer) => !isBlankAnswer(answer))}
      done={{
        title: t("client_portal.request.sent"),
        description: t("client_portal.request.sent_message", { portal: portal.name }),
        primaryAction: {
          label: t("client_portal.request.open"),
          onClick: () => router.push(getPath(requestId ? `requests/${requestId}` : "requests")),
        },
      }}
    />
  );
}
