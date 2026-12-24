/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Control } from "react-hook-form";
import { Controller } from "react-hook-form";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { useTranslation } from "@plane/i18n";
import type { IWebhook } from "@plane/types";
// local imports
import { hasEveryRecord, WEBHOOK_RECORDS } from "../utils";

export const INDIVIDUAL_WEBHOOK_OPTIONS: {
  key: keyof IWebhook;
  label: string;
  description: string;
}[] = [
  {
    key: "project",
    label: "Projects",
    description: "Project created, updated, or deleted",
  },
  {
    key: "cycle",
    label: "Cycles",
    description: "Cycle created, updated, or deleted",
  },
  {
    key: "issue",
    label: "Work items",
    description: "Work item created, updated, deleted, added to a cycle or module",
  },
  {
    key: "module",
    label: "Modules",
    description: "Module created, updated, or deleted",
  },
  {
    key: "issue_comment",
    label: "Work item comments",
    description: "Comment posted, updated, or deleted",
  },
];

/** What happens with these isn't just "created, changed or deleted". */
const RECORD_EVENTS: Partial<Record<(typeof WEBHOOK_RECORDS)[number], string>> = {
  review: "record_activity.webhooks.review",
  client_contact: "record_activity.webhooks.client_contact",
  proposal: "record_activity.webhooks.proposal",
  time_off: "time_off.webhook",
  time_week: "record_activity.webhooks.time_week",
};

type Props = {
  control: Control<IWebhook, any>;
};

export function WebhookIndividualEventOptions({ control }: Props) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-6 px-6">
      <div className="grid grid-cols-1 gap-x-4 gap-y-8 lg:grid-cols-2">
        {INDIVIDUAL_WEBHOOK_OPTIONS.map((option) => (
          <Controller
            key={option.key}
            control={control}
            name={option.key}
            render={({ field: { onChange, value } }) => (
              <CheckboxField
                name={option.key}
                label={option.label}
                size="lg"
                description={option.description}
                stretch="full"
                checked={value === true}
                onCheckedChange={onChange}
              />
            )}
          />
        ))}
      </div>
      <Controller
        control={control}
        name="records"
        render={({ field: { onChange, value } }) => {
          const picked: string[] = hasEveryRecord(value) ? [...WEBHOOK_RECORDS] : (value ?? []);
          return (
            <fieldset>
              <legend className="mb-4 text-body-xs-medium text-secondary">{t("record_activity.webhooks.title")}</legend>
              <div className="grid grid-cols-1 gap-x-4 gap-y-8 lg:grid-cols-2">
                {WEBHOOK_RECORDS.map((record) => (
                  <CheckboxField
                    key={record}
                    name={record}
                    label={t(`record_activity.types.${record}`)}
                    size="lg"
                    description={t(RECORD_EVENTS[record] ?? "record_activity.webhooks.default")}
                    stretch="full"
                    checked={picked.includes(record)}
                    onCheckedChange={(checked) =>
                      onChange(checked ? [...picked, record] : picked.filter((other) => other !== record))
                    }
                  />
                ))}
              </div>
            </fieldset>
          );
        }}
      />
    </div>
  );
}
