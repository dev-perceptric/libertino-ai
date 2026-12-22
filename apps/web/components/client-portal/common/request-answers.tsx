/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRequestAnswer } from "@plane/types";
import { renderFormattedDate } from "@plane/utils";
// local imports
import { ClientFileRow } from "./file-row";
import { useQuestionLabel } from "./use-question-label";

type Props = {
  answers: TRequestAnswer[];
  getFileUrl: (url: string) => string;
};

/** What the client filled in, next to the questions as they read that day. */
export function RequestAnswers(props: Props) {
  const { answers, getFileUrl } = props;
  // plane hooks
  const { t } = useTranslation();
  const getLabel = useQuestionLabel();

  if (answers.length === 0) return null;

  return (
    <dl className="flex flex-col gap-4">
      {answers.map((answer) => (
        <div key={answer.id} className="flex flex-col gap-1">
          <dt className="text-caption-md-medium text-tertiary">{getLabel(answer)}</dt>
          <dd className="text-body-xs-regular text-primary">
            {answer.value.length === 0 ? (
              <span className="text-placeholder">{t("client_portal.request.no_answer")}</span>
            ) : typeof answer.value === "string" ? (
              <span className="break-words whitespace-pre-wrap">
                {answer.type === "date" ? (renderFormattedDate(answer.value) ?? answer.value) : answer.value}
              </span>
            ) : (
              <span className="flex flex-col gap-1.5">
                {answer.value.map((file) => (
                  <ClientFileRow key={file.id} file={file} href={getFileUrl(file.url)} />
                ))}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
