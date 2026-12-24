/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProposalProblem } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";
// helpers
import { saveFile } from "@/helpers/save-file.helper";

/** "12 months" */
export const useMonths = (): ((count: number) => string) => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (count) =>
      new Intl.NumberFormat(getIntlLocale(currentLocale), {
        style: "unit",
        unit: "month",
        unitDisplay: "long",
      }).format(count),
    [currentLocale]
  );
};

/** What the server said about something that didn't work, in a toast. */
export const useProposalProblem = (): ((problem: unknown, title: string) => void) => {
  const { t } = useTranslation();
  return useCallback(
    (problem, title) => {
      const { error } = (problem ?? {}) as TProposalProblem;
      setToast({ type: "error", title, message: error ?? t("client_portal.common.try_again") });
    },
    [t]
  );
};

/** The name a PDF is saved under. Only what a file name can hold. */
export const savePdf = (file: Blob, number: string, version: number): void =>
  saveFile(file, `${number}-v${version}.pdf`);
