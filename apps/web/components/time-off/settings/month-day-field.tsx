/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { range } from "lodash-es";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// local imports
import { daysIn, splitMonthDay, toMonthDay, useMonthDays } from "./month-day";

type Props = {
  label: string;
  /** Such as "03-31". */
  value: string;
  onChange: (value: string) => void;
};

/** A day that comes back every year. */
export function MonthDayField(props: Props) {
  const { label, value, onChange } = props;
  // hooks
  const { months } = useMonthDays();
  const { t } = useTranslation();
  // derived values
  const { month, day } = splitMonthDay(value);

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      {/* The fields are wider by themselves than a phone has room for */}
      <div className="flex gap-2 [&_button]:min-w-0">
        <div className="min-w-0 flex-1">
          <SelectField
            size="lg"
            aria-label={t("time_off.year.month")}
            options={months}
            value={String(month)}
            onValueChange={(picked) => {
              const next = Number(picked ?? month);
              onChange(toMonthDay(next, Math.min(day, daysIn(next))));
            }}
          />
        </div>
        <div className="w-24 shrink-0">
          <SelectField
            size="lg"
            aria-label={t("time_off.year.day")}
            options={range(1, daysIn(month) + 1).map((number) => ({ value: String(number), label: String(number) }))}
            value={String(day)}
            onValueChange={(picked) => onChange(toMonthDay(month, Number(picked ?? day)))}
          />
        </div>
      </div>
    </fieldset>
  );
}
