/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateRangeSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TReportDays, TReportDefinition, TReportPeriodKey } from "@plane/types";
// components
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { PERIODS, useDaysText, useDayText } from "../helper";

type Props = {
  period: TReportDefinition["period"];
  /** The days the numbers are about, as the server worked them out */
  days: TReportDays | null | undefined;
  /** Without a date, a report is about now */
  hasDate: boolean;
  onChange: (period: TReportDefinition["period"]) => void;
};

/** Which days a report is about, with the real dates next to it. */
export function PeriodField(props: Props) {
  const { period, days, hasDate, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const { data: userProfile } = useUserProfile();
  const getDaysText = useDaysText();
  const getDayText = useDayText();

  if (!hasDate)
    return (
      <p className="flex h-8 items-center text-body-sm-regular text-secondary">
        {t("reports.period.as_it_is_now", { date: getDayText(today()) })}
      </p>
    );

  const isCustom = period.key === "custom";

  const handlePick = (key: TReportPeriodKey) => {
    // Your own dates start from the ones that are showing
    const own = days ?? { start: today(), end: today() };
    onChange(key === "custom" ? { key, ...own } : { key });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SelectField
        width="fit"
        size="md"
        aria-label={t("reports.period.label")}
        options={PERIODS.map((value) => ({ value, label: t(`reports.period.${value}`) }))}
        value={period.key}
        onValueChange={(value) => value && handlePick(value as TReportPeriodKey)}
      />
      {isCustom ? (
        <div className="w-full sm:w-72">
          <DateRangeSelect
            variant="select-md"
            placeholder={t("reports.period.pick_dates")}
            value={{
              from: period.start ? parseDay(period.start) : null,
              to: period.end ? parseDay(period.end) : null,
            }}
            onChange={({ from, to }) =>
              from && to && onChange({ key: "custom", start: toPayloadDate(from), end: toPayloadDate(to) })
            }
            formatLabel={({ from, to }) =>
              from && to ? getDaysText({ start: toPayloadDate(from), end: toPayloadDate(to) }) : ""
            }
            weekStartsOn={userProfile?.start_of_the_week}
            icon={<CalendarOutline />}
          />
        </div>
      ) : (
        days && <p className="text-body-sm-regular text-secondary">{getDaysText(days)}</p>
      )}
    </div>
  );
}
