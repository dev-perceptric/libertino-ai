/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";

type Props = {
  label: string;
  /** YYYY-MM-DD */
  value: string | null;
  onChange: (day: string | null) => void;
  error?: string;
  hint?: string;
  minDate?: Date;
  maxDate?: Date;
  disabled?: boolean;
};

/** A day in a form, with its name above it and what's wrong below it. */
export function DayField({ label, value, onChange, error, hint, minDate, maxDate, disabled }: Props) {
  // hooks
  const { data: profile } = useUserProfile();
  const { t } = useTranslation();

  return (
    <fieldset data-wrong={error ? "" : undefined} className="flex min-w-0 flex-col items-start">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <DateSelect
        variant="select-md"
        className="h-8 w-full max-w-none"
        value={value ? parseDay(value) : null}
        onChange={(day) => onChange(day ? toPayloadDate(day) : null)}
        weekStartsOn={profile?.start_of_the_week}
        icon={<CalendarOutline className="size-4" />}
        placeholder={t("who_owes.pick_day")}
        minDate={minDate}
        maxDate={maxDate}
        disabled={disabled}
      />
      {error ? (
        <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-caption-md-regular text-tertiary">{hint}</p>
      )}
    </fieldset>
  );
}
