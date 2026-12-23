/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { ChevronLeftOutline, ChevronRightOutline, SettingsOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TPlan, TPlanGrouping, TPlanSort } from "@plane/types";
import { addDays, getWeekStart } from "@plane/utils";
// components
import { today } from "@/components/time-tracking/helper";
// local imports
import { SIX_MONTHS, SIX_WEEKS, STEPS, TWO_WEEKS, usePlanText } from "./helper";
import { PlanFilters } from "./plan-filters";
import type { TPlanChange } from "./use-plan-change";
import type { TPlanViewState } from "./use-plan-view";
import { ViewsMenu } from "./views-menu";

const GROUPINGS: readonly TPlanGrouping[] = ["person", "project"];
const SORTS: readonly TPlanSort[] = ["name", "free"];
const SPANS = [
  { days: TWO_WEEKS, text_key: "planning.span.weeks_2" },
  { days: SIX_WEEKS, text_key: "planning.span.weeks_6" },
  { days: SIX_MONTHS, text_key: "planning.span.months_6" },
] as const;

/** By name, or "Who's free?". */
export function PlanSort(props: { value: TPlanSort; size?: "md" | "lg"; onChange: (sort: TPlanSort) => void }) {
  const { value, size = "md", onChange } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <SelectField
      width="fit"
      size={size}
      aria-label={t("planning.sort.label")}
      options={SORTS.map((sort) => ({ value: sort, label: t(`planning.sort.${sort}`) }))}
      value={value}
      onValueChange={(sort) => sort && onChange(sort as TPlanSort)}
    />
  );
}

type Props = {
  workspaceSlug: string;
  plan: TPlan | undefined;
  view: TPlanViewState;
  startsOn: number;
  changes: TPlanChange;
  onChange: (changes: Partial<TPlanViewState>) => void;
  onOpenSettings: () => void;
};

/** How you look at the plan: grouped by what, which days, whom. */
export function PlanToolbar(props: Props) {
  const { workspaceSlug, plan, view, startsOn, changes, onChange, onOpenSettings } = props;
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  // derived values
  const step = STEPS[view.span];

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-subtle px-page-x py-2">
      <div className="shrink-0">
        <Tabs
          variant="contained"
          stretch="auto"
          value={view.by}
          onValueChange={(by) => onChange({ by: by as TPlanGrouping })}
        >
          <TabsList aria-label={t("planning.by.label")}>
            {GROUPINGS.map((by) => (
              <Tab key={by} value={by} label={t(`planning.by.${by}`)} />
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="flex items-center gap-1">
        <IconButton
          variant="ghost"
          size="md"
          aria-label={t("planning.earlier")}
          icon={<Icon icon={ChevronLeftOutline} />}
          onClick={() => onChange({ first: addDays(view.first, -step) })}
        />
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("planning.today")}
          onClick={() => onChange({ first: getWeekStart(today(), startsOn) })}
        />
        <IconButton
          variant="ghost"
          size="md"
          aria-label={t("planning.later")}
          icon={<Icon icon={ChevronRightOutline} />}
          onClick={() => onChange({ first: addDays(view.first, step) })}
        />
      </div>
      <h2 aria-live="polite" className="text-body-xs-medium text-primary">
        {text.formatRangeWithYear(view.first, addDays(view.first, view.span - 1))}
      </h2>
      <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
        <SelectField<number>
          width="fit"
          size="md"
          aria-label={t("planning.span.label")}
          options={SPANS.map(({ days, text_key: key }) => ({ value: days, label: t(key) }))}
          value={view.span}
          onValueChange={(days) => {
            const span = SPANS.find((option) => option.days === days)?.days;
            if (span) onChange({ span });
          }}
        />
        <PlanSort value={view.sort} onChange={(sort) => onChange({ sort })} />
        {plan && <PlanFilters workspaceSlug={workspaceSlug} plan={plan} view={view} onChange={onChange} />}
        <ViewsMenu workspaceSlug={workspaceSlug} view={view} changes={changes} onOpen={onChange} />
        {plan?.can.manage && (
          <IconButton
            variant="ghost"
            size="md"
            aria-label={t("planning.settings.title")}
            icon={<Icon icon={SettingsOutline} />}
            onClick={onOpenSettings}
          />
        )}
      </div>
    </div>
  );
}
