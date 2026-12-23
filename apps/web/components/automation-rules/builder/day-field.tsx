/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TRuleDay } from "@plane/types";
// local imports
import { DaysInput } from "./days-input";

const NO_DAY = "none";
const DEFAULT_DAYS = 5;

/** What the number of days is counted from, as one choice. */
const UNITS = {
  today_calendar: { unit: "calendar", from: "today", sign: 1 },
  today_working: { unit: "working", from: "today", sign: 1 },
  due_date_calendar: { unit: "calendar", from: "due_date", sign: 1 },
  due_date_working: { unit: "working", from: "due_date", sign: 1 },
  due_date_calendar_before: { unit: "calendar", from: "due_date", sign: -1 },
  due_date_working_before: { unit: "working", from: "due_date", sign: -1 },
} as const satisfies Record<string, Pick<TRuleDay, "unit" | "from"> & { sign: number }>;

type TUnit = keyof typeof UNITS;
const UNIT_KEYS = Object.keys(UNITS).filter((key): key is TUnit => key in UNITS);
const isUnit = (value: string | null): value is TUnit => UNIT_KEYS.some((key) => key === value);

const toUnit = ({ unit, from, days }: TRuleDay) => `${from}_${unit}${days < 0 ? "_before" : ""}`;
const toDays = (amount: number, unit: string) => (amount && isUnit(unit) ? UNITS[unit].sign * amount : 0);

type Props = {
  label: string;
  value: TRuleDay | null | undefined;
  /** Null when there's no day, which only some places allow */
  onChange: (day: TRuleDay | null) => void;
  canBeEmpty?: boolean;
  /** A rule without a record has no due date to count from. */
  hasDueDate?: boolean;
};

/** A day that's some days from another one, such as 5 working days after today. */
export function DayField(props: Props) {
  const { label, value, onChange, canBeEmpty, hasDueDate = true } = props;
  // states
  const [picked, setPicked] = useState<string>();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const units = UNIT_KEYS.filter((key) => hasDueDate || UNITS[key].from === "today");
  const saved = value ? toUnit(value) : NO_DAY;
  // Zero days before a date and zero days after it are the same day, so only what was picked tells them apart
  const unit = value?.days === 0 && picked?.startsWith(saved) ? picked : saved;

  const pickUnit = (key: string | null) => {
    setPicked(key ?? undefined);
    if (!isUnit(key)) {
      onChange(null);
      return;
    }
    const { unit: kind, from } = UNITS[key];
    onChange({ unit: kind, from, days: toDays(Math.abs(value?.days ?? DEFAULT_DAYS), key) });
  };

  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <span className="text-body-sm-medium text-primary">{label}</span>
      <div className="flex gap-2">
        {value && (
          <div className="w-20 shrink-0">
            <DaysInput
              label={t("automation_rules.then_card.days")}
              value={Math.abs(value.days)}
              onChange={(days) => {
                setPicked(unit);
                onChange({ ...value, days: toDays(days, unit) });
              }}
            />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <SelectField
            size="lg"
            aria-label={t("automation_rules.then_card.count_from")}
            options={[
              ...(canBeEmpty ? [{ value: NO_DAY, label: t("automation_rules.then_card.no_due_date") }] : []),
              ...units.map((key) => ({ value: key, label: t(`automation_rules.day_unit.${key}`) })),
            ]}
            value={unit}
            onValueChange={pickUnit}
          />
        </div>
      </div>
    </div>
  );
}
