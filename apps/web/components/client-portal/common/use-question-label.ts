/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRequestQuestion } from "@plane/types";

/** The general request form comes with Libertino, so its questions follow the reader's language. */
export const useQuestionLabel = () => {
  const { t } = useTranslation();
  const generalLabels: Record<string, string> = {
    general_details: t("client_portal.request.general_details"),
    general_date: t("client_portal.request.general_date"),
    general_files: t("client_portal.files.title"),
  };
  return (question: Pick<TRequestQuestion, "id" | "label">) => generalLabels[question.id] ?? question.label;
};
