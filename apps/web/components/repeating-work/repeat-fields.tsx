/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { NumberField } from "@makeplane/propel/components/number-field";
import { AddOutline, CalendarOutline, MinusOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { getWeekdayName } from "./describe-rule";

const DAYS_OF_WEEK = 7;
/** Monday is 0. */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** A labeled group of controls that aren't fields themselves, with its error below. */
export function RepeatFieldset(props: { legend: string; error?: string; children: ReactNode }) {
  const { legend, error, children } = props;

  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{legend}</legend>
      {children}
      {error && (
        <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
          {error}
        </p>
      )}
    </fieldset>
  );
}

type NumberInputProps = {
  label: string;
  value: number | null;
  max: number;
  onChange: (value: number | null) => void;
};

/** A whole number from 1 on, to type or to step. */
export function NumberInput(props: NumberInputProps) {
  const { label, value, max, onChange } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <span className="block shrink-0">
      <NumberField
        size="lg"
        aria-label={label}
        min={1}
        max={max}
        value={value}
        onValueChange={onChange}
        decrement={
          <IconButton
            variant="ghost"
            size="md"
            aria-label={t("repeating_work.form.less")}
            icon={<Icon icon={MinusOutline} />}
          />
        }
        increment={
          <IconButton
            variant="ghost"
            size="md"
            aria-label={t("repeating_work.form.more")}
            icon={<Icon icon={AddOutline} />}
          />
        }
      />
    </span>
  );
}

/** One button per day, in the order of the person's week. Screen readers get the full names. */
export const WeekdayToggles = observer(function WeekdayToggles(props: {
  value: readonly number[];
  onChange: (weekdays: number[]) => void;
}) {
  const { value, onChange } = props;
  // hooks
  const { currentLocale } = useTranslation();
  const { data: userProfile } = useUserProfile();
  // In the profile Sunday is 0, in a rule Monday is
  const firstDay = ((userProfile?.start_of_the_week ?? 1) + DAYS_OF_WEEK - 1) % DAYS_OF_WEEK;
  const weekdays = WEEKDAYS.map((index) => (firstDay + index) % DAYS_OF_WEEK);

  return (
    <div className="flex flex-wrap gap-1.5">
      {weekdays.map((weekday) => (
        <Button
          key={weekday}
          variant={value.includes(weekday) ? "primary" : "secondary"}
          size="md"
          stretch="auto"
          label={getWeekdayName(weekday, currentLocale, "short")}
          aria-label={getWeekdayName(weekday, currentLocale, "long")}
          aria-pressed={value.includes(weekday)}
          onClick={() => onChange(WEEKDAYS.filter((day) => value.includes(day) !== (day === weekday)))}
        />
      ))}
    </div>
  );
});

/** A day that's always set. */
export const DayField = observer(function DayField(props: {
  value: string;
  minDate?: Date;
  onChange: (day: string) => void;
}) {
  const { value, minDate, onChange } = props;
  // store hooks
  const { data: userProfile } = useUserProfile();

  return (
    <DateSelect
      variant="select-md"
      className="w-full max-w-none"
      value={parseDay(value)}
      onChange={(day) => day && onChange(toPayloadDate(day))}
      minDate={minDate}
      weekStartsOn={userProfile?.start_of_the_week}
      icon={<CalendarOutline />}
    />
  );
});
