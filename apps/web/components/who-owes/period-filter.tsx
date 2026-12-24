/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// components
import { DayField } from "@/components/payments/day-field";
import { parseDay } from "@/components/time-tracking/helper";
// local imports
import type { TDays, TPeriod } from "./periods";

/** The first and the last day of a period of someone's own. */
export function OwnDays({ days, onChange }: { days: Partial<TDays>; onChange: (days: Partial<TDays>) => void }) {
  // hooks
  const { t } = useTranslation();

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <DayField
        label={t("who_owes.from")}
        value={days.from ?? null}
        maxDate={days.to ? parseDay(days.to) : undefined}
        onChange={(from) => onChange({ ...days, from: from ?? undefined })}
      />
      <DayField
        label={t("who_owes.to")}
        value={days.to ?? null}
        minDate={days.from ? parseDay(days.from) : undefined}
        onChange={(to) => onChange({ ...days, to: to ?? undefined })}
      />
    </div>
  );
}

type Props = {
  periods: readonly TPeriod[];
  value: TPeriod;
  onChange: (period: TPeriod) => void;
  /** In a form it has its name above it */
  isField?: boolean;
};

/** Which time it's about, by name. */
export function PeriodSelect({ periods, value, onChange, isField }: Props) {
  // hooks
  const { t } = useTranslation();
  // derived values
  const label = t("who_owes.period");
  const fieldProps = isField
    ? ({ size: "lg", label } as const)
    : ({ size: "md", width: "fit", "aria-label": label } as const);

  return (
    <SelectField<TPeriod>
      {...fieldProps}
      options={periods.map((period) => ({ value: period, label: t(`who_owes.periods.${period}`) }))}
      value={value}
      onValueChange={(period) => period && onChange(period)}
    />
  );
}
