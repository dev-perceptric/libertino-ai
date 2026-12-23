/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TRuleClock } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

const DAYS_IN_WEEK = 7;
const DAYS_IN_MONTH = 31;
/** A Monday, to name the days of the week from. */
const A_MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;

export const DEFAULT_CLOCK: TRuleClock = { every: "week", weekday: 0, day: 1, time: "09:00" };

/** February has no 29th in most years. */
const FIRST_MISSING_DAY = 29;

const EVERY: TRuleClock["every"][] = ["day", "week", "month"];
const isEvery = (value: string | null): value is TRuleClock["every"] => EVERY.some((every) => every === value);

type Props = {
  value: TRuleClock;
  onChange: (clock: TRuleClock) => void;
};

/** How often a rule runs, on which day and at what time. */
export function ClockFields(props: Props) {
  const { value, onChange } = props;
  // plane hooks
  const { t, currentLocale } = useTranslation();
  // derived values
  const weekday = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { weekday: "long", timeZone: "UTC" });

  return (
    <div className="grid grid-cols-1 gap-3 @md:grid-cols-3">
      <SelectField
        size="lg"
        label={t("automation_rules.when_card.every")}
        options={EVERY.map((every) => ({ value: every, label: t(`automation_rules.when_card.every_${every}`) }))}
        value={value.every}
        onValueChange={(every) => isEvery(every) && onChange({ ...value, every })}
      />
      {value.every === "week" && (
        <SelectField
          size="lg"
          label={t("automation_rules.when_card.weekday")}
          options={Array.from({ length: DAYS_IN_WEEK }, (_, day) => ({
            value: String(day),
            label: weekday.format(A_MONDAY + day * DAY_MS),
          }))}
          value={String(value.weekday)}
          onValueChange={(day) => onChange({ ...value, weekday: Number(day) })}
        />
      )}
      {value.every === "month" && (
        <SelectField
          size="lg"
          label={t("automation_rules.when_card.month_day")}
          options={Array.from({ length: DAYS_IN_MONTH }, (_, index) => ({
            value: String(index + 1),
            label: index + 1 === DAYS_IN_MONTH ? t("automation_rules.when_card.last_day") : String(index + 1),
          }))}
          hint={
            value.day >= FIRST_MISSING_DAY && value.day < DAYS_IN_MONTH
              ? t("automation_rules.when_card.month_day_hint")
              : undefined
          }
          value={String(value.day)}
          onValueChange={(day) => onChange({ ...value, day: Number(day) })}
        />
      )}
      <InputField
        size="lg"
        orientation="vertical"
        type="time"
        label={t("automation_rules.when_card.time")}
        hint={t("automation_rules.when_card.time_hint")}
        value={value.time}
        onChange={(event) => event.target.value && onChange({ ...value, time: event.target.value })}
      />
    </div>
  );
}
