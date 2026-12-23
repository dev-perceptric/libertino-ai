/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { groupBy, sortBy, sumBy } from "lodash-es";
import useSWR from "swr";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { LinearProgress } from "@makeplane/propel/components/linear-progress";
import type { LinearProgressVariant } from "@makeplane/propel/components/linear-progress";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { useTranslation } from "@plane/i18n";
import type { TAIUsage, TAIUsageRow } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { useDates } from "@/components/project-overview/helper";
import { getIntlLocale, parseDay } from "@/components/time-tracking/helper";
import { numberColumn } from "@/components/time-tracking/report-table";
// helpers
import { downloadCsv } from "@/helpers/csv.helper";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { nextMonth, useDollars } from "../helper";
import { AI_PROVIDERS } from "../providers";
import { AISettingsCard } from "./card";
import type { TAISettingsCardProps } from "./use-save-settings";

const aiService = new AIService();

type TGrouping = "feature" | "person";

type TGroup = { id: string; name: string; questions: number; cost: number };

const FULL = 100;
const WARN_AT = 80;

const variantOf = (percent: number): LinearProgressVariant => {
  if (percent >= FULL) return "danger";
  return percent >= WARN_AT ? "warning" : "brand";
};

type TNoticeProps = { cost: number; limit: number; month: string; actions?: ReactNode };

/** Says that the limit is close or reached. Nothing before that. */
export function AILimitNotice(props: TNoticeProps) {
  const { cost, limit, month, actions } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const { formatDate } = useDates();
  // derived values
  const percent = limit ? (cost / limit) * FULL : 0;
  const share = new Intl.NumberFormat(getIntlLocale(currentLocale), { style: "percent" });
  const date = formatDate(nextMonth(month));

  if (percent < WARN_AT) return null;
  return (
    <Banner
      placement="inline"
      variant={percent >= FULL ? "danger" : "warning"}
      title={
        percent >= FULL
          ? t("ai_assistant.usage.reached", { date })
          : t("ai_assistant.usage.warning", { percent: share.format(Math.floor(percent) / FULL), date })
      }
      actions={actions}
    />
  );
}

function UsageMonth(props: { workspaceSlug: string; usage: TAIUsage; isThisMonth: boolean; providerName?: string }) {
  const { workspaceSlug, usage, isThisMonth, providerName } = props;
  // states
  const [grouping, setGrouping] = useState<TGrouping>("feature");
  // hooks
  const { t, currentLocale } = useTranslation();
  const formatDollars = useDollars();
  // derived values
  const limit = Number(usage.limit);
  const cost = Number(usage.cost);
  const percent = limit ? (cost / limit) * FULL : 0;
  const number = new Intl.NumberFormat(getIntlLocale(currentLocale));

  const nameOf: Record<TGrouping, (row: TAIUsageRow) => string> = {
    feature: (row) => t(`ai_assistant.features.${row.feature}`),
    person: (row) => row.person || t("ai_assistant.usage.former_person"),
  };
  const groups: TGroup[] = Object.entries(
    groupBy(usage.rows, (row) => (grouping === "feature" ? row.feature : (row.person_id ?? "")))
  ).map(([id, rows]) => ({
    id: id || "none",
    name: rows[0] ? nameOf[grouping](rows[0]) : "",
    questions: sumBy(rows, "questions"),
    cost: sumBy(rows, (row) => Number(row.cost)),
  }));

  const columns: DataTableColumn<TGroup>[] = [
    {
      key: "name",
      content: t(`ai_assistant.usage.columns.${grouping}`),
      tdRender: (row) => (
        <span className="block min-w-20 text-body-xs-medium wrap-anywhere whitespace-normal text-primary">
          {row.name}
        </span>
      ),
    },
    numberColumn("questions", t("ai_assistant.usage.columns.questions"), (row) => number.format(row.questions)),
    numberColumn("cost", t("ai_assistant.usage.columns.cost"), (row) => formatDollars(row.cost)),
  ];

  const handleDownload = () =>
    downloadCsv(
      `${workspaceSlug}-ai-${usage.month.slice(0, 7)}`,
      [
        { label: t("ai_assistant.usage.columns.person"), value: nameOf.person },
        { label: t("ai_assistant.usage.columns.feature"), value: nameOf.feature },
        { label: t("ai_assistant.usage.columns.questions"), value: (row) => row.questions },
        { label: t("ai_assistant.usage.columns.input_tokens"), value: (row) => row.input_tokens },
        { label: t("ai_assistant.usage.columns.output_tokens"), value: (row) => row.output_tokens },
        { label: t("ai_assistant.usage.columns.cost_usd"), value: (row) => Number(row.cost) },
      ],
      usage.rows
    );

  return (
    <>
      {isThisMonth && <AILimitNotice cost={cost} limit={limit} month={usage.month} />}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-h6-medium text-primary tabular-nums">
            {limit
              ? t("ai_assistant.usage.used", { cost: formatDollars(cost), limit: formatDollars(limit) })
              : t("ai_assistant.usage.used_no_limit", { cost: formatDollars(cost) })}
          </p>
          <p className="text-body-xs-regular text-tertiary tabular-nums">
            {t("ai_assistant.usage.questions_count", { count: usage.questions })}
          </p>
        </div>
        {!!limit && (
          <LinearProgress
            value={Math.min(FULL, percent)}
            size="sm"
            variant={variantOf(percent)}
            showValue={false}
            aria-label={t("ai_assistant.usage.bar")}
          />
        )}
      </div>
      {groups.length ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Tabs variant="contained" value={grouping} onValueChange={(value) => setGrouping(value as TGrouping)}>
                <TabsList aria-label={t("ai_assistant.usage.by")}>
                  <Tab value="feature" label={t("ai_assistant.usage.by_feature")} />
                  <Tab value="person" label={t("ai_assistant.usage.by_person")} />
                </TabsList>
              </Tabs>
            </div>
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.usage.download")}
              onClick={handleDownload}
            />
          </div>
          <DataTable<TGroup>
            columns={columns}
            data={sortBy(groups, [(group) => -group.cost, (group) => -group.questions])}
            keyExtractor={(row) => row.id}
          />
          {providerName && (
            <p className="text-caption-md-regular text-tertiary">
              {t("ai_assistant.usage.estimate", { provider: providerName })}
            </p>
          )}
        </div>
      ) : (
        <p className="py-4 text-center text-body-xs-regular text-tertiary">
          {t(`ai_assistant.usage.${isThisMonth ? "empty" : "empty_past"}`)}
        </p>
      )}
    </>
  );
}

/** What AI help cost, by month. It never shows what anyone asked. */
export function AIUsageCard(props: TAISettingsCardProps) {
  const { workspaceSlug, settings } = props;
  // states
  const [pickedMonth, setPickedMonth] = useState<string>();
  // hooks
  const { t, currentLocale } = useTranslation();
  const month = pickedMonth ?? settings.month;
  const { data, error, mutate } = useSWR(
    // A new limit changes how much of it is used
    `AI_USAGE_${workspaceSlug}_${month}_${settings.monthly_limit}`,
    () => aiService.usage(workspaceSlug, month),
    { keepPreviousData: true }
  );
  // derived values
  const monthName = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { month: "long", year: "numeric" });

  return (
    <AISettingsCard title={t("ai_assistant.usage.title")}>
      {data ? (
        <>
          {data.months.length > 1 && (
            <SelectField
              size="lg"
              width="fit"
              label={t("ai_assistant.usage.month")}
              options={data.months.map((value) => ({ value, label: monthName.format(parseDay(value)) }))}
              value={month}
              onValueChange={(value) => {
                if (value) setPickedMonth(value);
              }}
            />
          )}
          <UsageMonth
            workspaceSlug={workspaceSlug}
            usage={data}
            isThisMonth={data.month === settings.month}
            providerName={settings.provider ? AI_PROVIDERS[settings.provider].name : undefined}
          />
        </>
      ) : error ? (
        <PortalLoadError onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      )}
    </AISettingsCard>
  );
}
