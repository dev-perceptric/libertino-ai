/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateRangeSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffUnit } from "@plane/types";
// components
import { parseDay, toPayloadDate, today } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { ChoiceField } from "./choice-field";
import { addDays, useDays } from "./helper";
import type { TDayPart, TTimeOffForm } from "./use-form";

const FRIDAY = 5;

type Props = {
  form: TTimeOffForm;
  part: TDayPart;
  isOneDay: boolean;
  unit: TTimeOffUnit;
  error: string | undefined;
  onChange: (changes: Partial<TTimeOffForm>) => void;
};

/** Which days, and whether it's all of them. */
export const DayFields = observer(function DayFields(props: Props) {
  const { form, part, isOneDay, unit, error, onChange } = props;
  // hooks
  const { data: userProfile } = useUserProfile();
  const { formatDays } = useDays();
  const { t } = useTranslation();
  // derived values
  const now = today();
  const daysToFriday = FRIDAY - parseDay(now).getDay();
  const shortcuts = [
    { label: t("time_off.form.today"), day: now },
    { label: t("time_off.form.tomorrow"), day: addDays(now, 1) },
    // On Thursday that's tomorrow
    ...(daysToFriday > 1 ? [{ label: t("time_off.form.this_friday"), day: addDays(now, daysToFriday) }] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <fieldset aria-describedby={error ? "time-off-days-error" : undefined}>
        <legend className="mb-1.5 text-body-sm-medium text-primary">{t("time_off.form.days")}</legend>
        <div className="flex flex-col gap-2">
          <DateRangeSelect
            variant="select-md"
            className="w-full max-w-none"
            value={{
              from: form.firstDay ? parseDay(form.firstDay) : null,
              to: form.lastDay ? parseDay(form.lastDay) : null,
            }}
            onChange={({ from, to }) => {
              if (from && to) onChange({ firstDay: toPayloadDate(from), lastDay: toPayloadDate(to) });
            }}
            formatLabel={({ from, to }) =>
              from && to ? formatDays({ first_day: toPayloadDate(from), last_day: toPayloadDate(to) }) : ""
            }
            placeholder={t("time_off.form.pick_days")}
            weekStartsOn={userProfile?.start_of_the_week}
            icon={<CalendarOutline />}
          />
          {error && (
            <p id="time-off-days-error" role="alert" className="text-body-xs-regular text-danger-primary">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {shortcuts.map(({ label, day }) => (
              <Button
                key={day}
                variant="secondary"
                size="sm"
                stretch="auto"
                label={label}
                onClick={() => onChange({ firstDay: day, lastDay: day })}
              />
            ))}
          </div>
        </div>
      </fieldset>
      {form.firstDay && isOneDay && (
        <div className="flex flex-col gap-3">
          <ChoiceField
            label={t("time_off.form.how_much")}
            value={part}
            onChange={(value) => onChange({ part: value })}
            options={[
              { value: "whole", label: t("time_off.form.whole_day") },
              { value: "half", label: t("time_off.form.half_day") },
              ...(unit === "hours" ? [{ value: "hours" as const, label: t("time_off.form.some_hours") }] : []),
            ]}
          />
          {part === "hours" && (
            <div className="w-32">
              <InputField
                size="lg"
                orientation="vertical"
                name="hours"
                inputMode="decimal"
                autoComplete="off"
                label={t("time.form.hours")}
                value={form.hours}
                onChange={(e) => onChange({ hours: e.target.value })}
              />
            </div>
          )}
        </div>
      )}
      {form.firstDay && !isOneDay && (
        <div className="flex flex-col gap-3">
          <CheckboxField
            size="lg"
            label={t("time_off.days.first_half")}
            checked={form.isFirstHalf}
            onCheckedChange={(checked) => onChange({ isFirstHalf: checked })}
          />
          <CheckboxField
            size="lg"
            label={t("time_off.days.last_half")}
            checked={form.isLastHalf}
            onCheckedChange={(checked) => onChange({ isLastHalf: checked })}
          />
        </div>
      )}
    </div>
  );
});
