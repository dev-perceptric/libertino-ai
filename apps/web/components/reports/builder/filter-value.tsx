/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TReportFieldKind, TReportFilterValue, TReportValues } from "@plane/types";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// local imports
import { fromPicked, isThing, toPicked, useFieldLabel, useFilterChoices } from "../helper";

const HOUR = 60;
const YES = "yes";
const NO = "no";

/** "1:30" and "1.5" are an hour and a half. Anything else isn't a time. */
const readMinutes = (text: string): number | undefined => {
  const [hours, minutes, ...rest] = text.trim().split(":");
  if (rest.length > 0 || !hours) return undefined;
  if (minutes === undefined) {
    const total = Math.round(Number(hours.replace(",", ".")) * HOUR);
    return Number.isFinite(total) && total >= 0 ? total : undefined;
  }
  const [whole, part] = [Number(hours), Number(minutes)];
  const isTime = Number.isInteger(whole) && Number.isInteger(part) && whole >= 0 && part >= 0 && part < HOUR;
  return isTime ? whole * HOUR + part : undefined;
};

const writeMinutes = (value: number) => `${Math.floor(value / HOUR)}:${String(value % HOUR).padStart(2, "0")}`;

type Props = {
  field: string;
  kind: TReportFieldKind;
  value: TReportFilterValue;
  values: TReportValues;
  onChange: (value: TReportFilterValue) => void;
};

function MinutesValue(props: Pick<Props, "value" | "onChange">) {
  const { value, onChange } = props;
  // states
  const [text, setText] = useState(typeof value === "number" ? writeMinutes(value) : "");
  // hooks
  const { t } = useTranslation();
  const isWrong = Boolean(text.trim()) && readMinutes(text) === undefined;

  return (
    <InputField
      size="md"
      orientation="vertical"
      name="minutes"
      autoComplete="off"
      label={t("reports.filter.minutes")}
      value={text}
      error={isWrong ? t("reports.filter.minutes_error") : undefined}
      onChange={(e) => {
        setText(e.target.value);
        onChange(readMinutes(e.target.value) ?? null);
      }}
    />
  );
}

function PickedValues(props: Props) {
  const { field, kind, value, values, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const getChoices = useFilterChoices();
  const getFieldLabel = useFieldLabel();
  // derived values
  const picked = Array.isArray(value) ? value.map(toPicked) : [];
  const choices = getChoices(kind, values);
  // Something out of reach stays in the filter, so it stays in the list too
  const hidden = picked
    .filter((item) => !choices.some((choice) => choice.value === item))
    .map((item) => ({ value: item, label: isThing(kind) ? t(`reports.filter.hidden_${kind}`) : item }));
  const items = [...choices, ...hidden];

  return (
    <ComboboxField
      multiple
      size="md"
      aria-label={getFieldLabel(field)}
      placeholder={t("reports.filter.pick")}
      items={items}
      getItemValue={(item) => item.value}
      getItemLabel={(item) => item.label}
      value={picked}
      onValueChange={(next) => onChange(next.map(fromPicked))}
      maxVisible={2}
      overflowLabel={(count, { visibleCount }) =>
        t(visibleCount > 0 ? "reports.filter.more" : "reports.filter.selected", { count })
      }
      selectAllLabel={t("reports.filter.select_all")}
      searchLabel={t("reports.filter.search")}
      empty={t("reports.filter.no_match")}
    />
  );
}

/** What a filter looks for: things from a list, words, a day, a length or yes or no. */
export function FilterValue(props: Props) {
  const { kind, value, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const { data: userProfile } = useUserProfile();

  if (kind === "minutes") return <MinutesValue value={value} onChange={onChange} />;
  if (kind === "bool")
    return (
      <SelectField
        size="md"
        aria-label={t("reports.filter.pick")}
        options={[
          { value: YES, label: t("reports.values.yes") },
          { value: NO, label: t("reports.values.no") },
        ]}
        value={value === false ? NO : YES}
        onValueChange={(next) => onChange(next === YES)}
      />
    );
  if (kind === "date")
    return (
      <DateSelect
        variant="select-md"
        className="w-full max-w-none"
        placeholder={t("reports.filter.day")}
        value={typeof value === "string" ? parseDay(value) : null}
        onChange={(day) => onChange(day ? toPayloadDate(day) : null)}
        weekStartsOn={userProfile?.start_of_the_week}
        icon={<CalendarOutline />}
      />
    );
  if (kind === "text" || kind === "work_item")
    return (
      <InputField
        size="md"
        orientation="vertical"
        name="words"
        autoComplete="off"
        label={t("reports.filter.words")}
        maxLength={200}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  return <PickedValues {...props} />;
}
