/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline, CloseOutline, FilterOutline } from "@makeplane/propel/icons";
import { DateRangeSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TReportCompare, TReportDays, TReportPage, TReportPeriodKey } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { fromPicked, PERIODS, toPicked, useDaysText, useFilterChoices } from "@/components/reports/helper";
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useDashboardDays } from "@/hooks/use-dashboards";
import { useReportSources } from "@/hooks/use-reports";
// local imports
import type { TDashboardFilter } from "./choices";
import { COMPARES, countChoices, FILTERS } from "./choices";

// A select can't hold an empty value
const OWN = "own";
const NOTHING = "nothing";
// The server takes this many of each
const MAX_PICKED = 20;

type TFieldProps = {
  workspaceSlug: string;
  choices: TReportPage;
  /** The dates the charts are about, as the server worked them out */
  days: TReportDays | undefined;
  /** Under each other with labels, for phones */
  isStacked?: boolean;
  onChange: (choices: TReportPage) => void;
};

function PeriodFields(props: Omit<TFieldProps, "workspaceSlug">) {
  const { choices, days, isStacked = false, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const { data: userProfile } = useUserProfile();
  const getDaysText = useDaysText();
  // derived values
  const { period, compare } = choices;
  const size = isStacked ? "lg" : "md";
  const width = isStacked ? undefined : "fit";
  const getLabel = (text: string) => (isStacked ? { label: text } : { "aria-label": text });

  const handlePeriod = (key: string) => {
    // Your own dates start from the ones that are showing
    const own = days ?? { start: today(), end: today() };
    if (key === OWN) onChange({ ...choices, period: undefined, compare: undefined });
    else onChange({ ...choices, period: { key: key as TReportPeriodKey, ...(key === "custom" ? own : {}) } });
  };

  return (
    <>
      <SelectField
        {...getLabel(t("reports.period.label"))}
        size={size}
        width={width}
        options={[
          { value: OWN, label: t("dashboards.bar.own_period") },
          ...PERIODS.map((value) => ({ value, label: t(`reports.period.${value}`) })),
        ]}
        value={period?.key ?? OWN}
        onValueChange={(value) => value && handlePeriod(value)}
      />
      {period?.key === "custom" && (
        <DateRangeSelect
          variant="select-md"
          placeholder={t("reports.period.pick_dates")}
          value={{
            from: period.start ? parseDay(period.start) : null,
            to: period.end ? parseDay(period.end) : null,
          }}
          onChange={({ from, to }) =>
            from &&
            to &&
            onChange({ ...choices, period: { key: "custom", start: toPayloadDate(from), end: toPayloadDate(to) } })
          }
          formatLabel={({ from, to }) =>
            from && to ? getDaysText({ start: toPayloadDate(from), end: toPayloadDate(to) }) : ""
          }
          weekStartsOn={userProfile?.start_of_the_week}
          icon={<CalendarOutline />}
        />
      )}
      {period && (
        <SelectField
          {...getLabel(t("dashboards.bar.compare"))}
          size={size}
          width={width}
          options={[
            { value: NOTHING, label: t(isStacked ? "dashboards.bar.nothing" : "dashboards.bar.no_compare") },
            ...COMPARES.map((value) => ({ value, label: t(`dashboards.bar.${value}`) })),
          ]}
          value={compare ?? NOTHING}
          onValueChange={(value) =>
            onChange({ ...choices, compare: !value || value === NOTHING ? undefined : (value as TReportCompare) })
          }
        />
      )}
    </>
  );
}

function FilterField(props: Omit<TFieldProps, "days"> & { field: TDashboardFilter }) {
  const { workspaceSlug, field, choices, isStacked = false, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const getChoices = useFilterChoices();
  const { data: catalog } = useReportSources(workspaceSlug);
  // derived values
  const label = t(`reports.fields.${field}`);
  const picked = (choices[field] ?? []).map(toPicked);
  const known = catalog ? getChoices(field, catalog.values) : [];
  // Something out of reach stays picked, so it stays in the list too
  const items = [
    ...known,
    ...picked
      .filter((value) => catalog && !known.some((item) => item.value === value))
      .map((value) => ({ value, label: t(`reports.filter.hidden_${field}`) })),
  ];

  return (
    <ComboboxField
      // The names come in after the first look
      key={items.length}
      multiple
      {...(isStacked ? { label, size: "lg" } : { "aria-label": label, variant: "pill", size: "md" })}
      placeholder={t(`dashboards.bar.all_${field}`)}
      items={items}
      getItemValue={({ value }) => value}
      getItemLabel={(item) => item.label}
      value={picked}
      onValueChange={(next) => onChange({ ...choices, [field]: next.slice(0, MAX_PICKED).map(fromPicked) })}
      maxVisible={1}
      overflowLabel={(count, { visibleCount }) =>
        t(visibleCount > 0 ? "reports.filter.more" : "reports.filter.selected", { count })
      }
      selectAllLabel={t("reports.filter.select_all")}
      searchLabel={t("reports.filter.search")}
      empty={t("reports.filter.no_match")}
    />
  );
}

type Props = Omit<TFieldProps, "days" | "isStacked"> & {
  /** Back to how the dashboard was saved */
  onReset?: () => void;
};

/** One period and the same filters for every chart. On phones they're behind a button. */
export function DashboardBar(props: Props) {
  const { workspaceSlug, choices, onChange, onReset } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const getDaysText = useDaysText();
  const days = useDashboardDays(workspaceSlug, choices);
  // derived values
  const count = countChoices(choices);

  const renderFields = (isStacked: boolean) => (
    <>
      <PeriodFields choices={choices} days={days} isStacked={isStacked} onChange={onChange} />
      {FILTERS.map((field) => (
        <FilterField
          key={field}
          workspaceSlug={workspaceSlug}
          field={field}
          choices={choices}
          isStacked={isStacked}
          onChange={onChange}
        />
      ))}
    </>
  );

  const renderReset = () =>
    onReset && <Button variant="ghost" size="md" stretch="auto" label={t("dashboards.bar.reset")} onClick={onReset} />;

  const dates = days && choices.period?.key !== "custom" && (
    <p className="text-body-xs-regular text-tertiary">{getDaysText(days)}</p>
  );

  return (
    <div role="group" aria-label={t("dashboards.bar.title")} className="mb-5">
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        {renderFields(false)}
        {renderReset()}
        {dates}
      </div>
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 md:hidden")}>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={FilterOutline} />}
          label={count ? t("dashboards.bar.open_count", { count }) : t("dashboards.bar.title")}
          onClick={() => setIsOpen(true)}
        />
        {dates}
      </div>
      <Drawer open={isOpen} swipeDirection="right" onOpenChange={setIsOpen}>
        <DrawerPanel variant="overlay" side="end" size="sm" backdrop>
          <DrawerHeader>
            <DrawerTitle>{t("dashboards.bar.title")}</DrawerTitle>
            <DrawerHeaderActions side="end">
              <DrawerClose
                render={
                  <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
                }
              />
            </DrawerHeaderActions>
          </DrawerHeader>
          <DrawerBody tabIndex={0}>
            <div className="flex flex-col gap-5">
              {renderFields(true)}
              <span className="self-start">{renderReset()}</span>
            </div>
          </DrawerBody>
        </DrawerPanel>
      </Drawer>
    </div>
  );
}
