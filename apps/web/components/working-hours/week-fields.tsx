/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { parseHours, sum, useHoursText, WEEKDAYS } from "./helper";

type Props = {
  legend: string;
  /** What was typed for each day from Monday. */
  hours: readonly string[];
  showsErrors: boolean;
  onChange: (hours: string[]) => void;
};

/** Seven fields from Monday to Sunday, with the total of the week. */
export function WeekFields(props: Props) {
  const { legend, hours, showsErrors, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const { weekdays } = useHoursText();
  const formatDuration = useDuration();
  // derived values
  const minutes = hours.map(parseHours);

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{legend}</legend>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {WEEKDAYS.map((day) => (
          <InputField
            key={day}
            size="lg"
            orientation="vertical"
            inputMode="decimal"
            autoComplete="off"
            maxLength={5}
            label={weekdays[day] ?? ""}
            placeholder="0"
            value={hours[day] ?? ""}
            // Only the red border. What's wrong stands once below, for all days
            error={showsErrors && minutes[day] === undefined ? "" : undefined}
            onChange={(e) => onChange(hours.map((old, index) => (index === day ? e.target.value : old)))}
          />
        ))}
      </div>
      <p className="text-caption-md-regular text-tertiary" aria-live="polite">
        {t("working_hours.a_week", { hours: formatDuration(sum(minutes.map((day) => day ?? 0))) })}
      </p>
    </fieldset>
  );
}
