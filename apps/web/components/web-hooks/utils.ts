/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// helpers
import type { IWebhook, IWorkspace, TWebhookEventTypes } from "@plane/types";
import { renderFormattedPayloadDate } from "@plane/utils";
// types

/** The records a webhook can follow, next to projects, cycles, modules and work items. */
export const WEBHOOK_RECORDS = [
  "request",
  "review",
  "project_update",
  "client_contact",
  "deal",
  "booking",
  "placeholder",
  "time_off",
  "budget",
<<<<<<< HEAD
  "invoice",
  "time_entry",
  "time_week",
=======
  "expense",
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
] as const;

/** Every record, also the ones a later version adds. */
const EVERY_RECORD = "*";

export const hasEveryRecord = (records: string[] | undefined) => Boolean(records?.includes(EVERY_RECORD));

const EVERYTHING = {
  project: true,
  cycle: true,
  module: true,
  issue: true,
  issue_comment: true,
  records: [EVERY_RECORD],
};

/** What a webhook hears about: everything, or what's ticked. */
export const getWebhookEvents = (formData: IWebhook, eventType: TWebhookEventTypes) =>
  eventType === "all"
    ? EVERYTHING
    : {
        project: formData.project ?? false,
        cycle: formData.cycle ?? false,
        module: formData.module ?? false,
        issue: formData.issue ?? false,
        issue_comment: formData.issue_comment ?? false,
        records: hasEveryRecord(formData.records) ? [...WEBHOOK_RECORDS] : (formData.records ?? []),
      };

export const getCurrentHookAsCSV = (
  currentWorkspace: IWorkspace | null,
  webhook: IWebhook | undefined,
  secretKey: string | undefined
) => ({
  id: webhook?.id || "",
  url: webhook?.url || "",
  created_at: renderFormattedPayloadDate(webhook?.created_at || "") ?? "",
  updated_at: renderFormattedPayloadDate(webhook?.updated_at || "") ?? "",
  is_active: webhook?.is_active?.toString() || "",
  secret_key: secretKey || "",
  project: webhook?.project?.toString() || "",
  issue: webhook?.issue?.toString() || "",
  module: webhook?.module?.toString() || "",
  cycle: webhook?.cycle?.toString() || "",
  issue_comment: webhook?.issue_comment?.toString() || "",
  records: webhook?.records?.join(" ") || "",
  workspace: currentWorkspace?.name || "",
});
