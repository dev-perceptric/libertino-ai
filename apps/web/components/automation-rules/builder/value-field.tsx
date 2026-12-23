/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TRuleConditionValue, TRuleField, TRuleFieldKind } from "@plane/types";
// local imports
import { MAX_DAYS, MAX_WORK_ITEM_NAME } from "../content";
import { ThingPicker } from "../pickers";
import { useRuleThings } from "../rule-things";

const MINUTES = "minutes";
const MINUTES_IN_HOUR = 60;
const HOUR_STEP = 0.25;

type Props = {
  field: TRuleField;
  value: TRuleConditionValue;
  onChange: (value: TRuleConditionValue) => void;
};

const getIds = (value: TRuleConditionValue): string[] => (Array.isArray(value) ? value : []);

const IdsValue = observer(function IdsValue({ field, value, onChange }: Props) {
  // hooks
  const { t } = useTranslation();
  const { getThings } = useRuleThings();

  return (
    <ThingPicker
      label={t("automation_rules.if_card.value")}
      isLabelHidden
      things={getThings(field.of)}
      value={getIds(value)}
      onChange={onChange}
    />
  );
});

const ChoiceValue = observer(function ChoiceValue({ field, value, onChange }: Props) {
  // hooks
  const { t } = useTranslation();
  const { writer } = useRuleThings();

  return (
    <ThingPicker
      label={t("automation_rules.if_card.value")}
      isLabelHidden
      things={field.choices.map((choice) => ({ id: choice, name: writer.value(field.key, choice) }))}
      value={getIds(value)}
      onChange={onChange}
    />
  );
});

function TextValue({ value, onChange }: Props) {
  // plane hooks
  const { t } = useTranslation();

  return (
    <InputField
      size="lg"
      orientation="vertical"
      aria-label={t("automation_rules.if_card.value")}
      maxLength={MAX_WORK_ITEM_NAME}
      value={typeof value === "string" ? value : ""}
      onChange={({ target }) => onChange(target.value || null)}
    />
  );
}

function NumberValue({ field, value, onChange }: Props) {
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const isTime = field.key === MINUTES;
  const scale = isTime ? MINUTES_IN_HOUR : 1;

  return (
    <InputField
      size="lg"
      orientation="vertical"
      type="number"
      step={isTime ? HOUR_STEP : "any"}
      aria-label={t("automation_rules.if_card.value")}
      hint={isTime ? t("automation_rules.if_card.minutes_hint") : undefined}
      value={typeof value === "number" ? value / scale : ""}
      onChange={({ target }) => {
        const amount = Number(target.value) * scale;
        const rounded = isTime ? Math.round(amount) : amount;
        onChange(target.value ? rounded : null);
      }}
    />
  );
}

function YesNoValue({ value, onChange }: Props) {
  // plane hooks
  const { t } = useTranslation();

  return (
    <SelectField
      size="lg"
      aria-label={t("automation_rules.if_card.value")}
      options={[
        { value: "yes", label: t("automation_rules.yes") },
        { value: "no", label: t("automation_rules.no") },
      ]}
      value={value === false ? "no" : "yes"}
      onValueChange={(answer) => onChange(answer === "yes")}
    />
  );
}

const FIXED = "fixed";
const AHEAD = "ahead";
const AGO = "ago";

const getDateKind = (value: TRuleConditionValue): string => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return FIXED;
  return value.days < 0 ? AGO : AHEAD;
};

/** A fixed day, or one that moves along with today. */
function DateValue({ value, onChange }: Props) {
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const kind = getDateKind(value);
  const days = value !== null && typeof value === "object" && !Array.isArray(value) ? Math.abs(value.days) : 1;
  const toDays = (amount: number, as: string) => ({ days: as === AGO ? -amount : amount });

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
      <SelectField
        size="lg"
        aria-label={t("automation_rules.if_card.date_kind")}
        options={[
          { value: FIXED, label: t("automation_rules.if_card.fixed_date") },
          { value: AHEAD, label: t("automation_rules.if_card.days_ahead") },
          { value: AGO, label: t("automation_rules.if_card.days_ago") },
        ]}
        value={kind}
        onValueChange={(next) => next && onChange(next === FIXED ? null : toDays(days, next))}
      />
      {kind === FIXED ? (
        <InputField
          size="lg"
          orientation="vertical"
          type="date"
          aria-label={t("automation_rules.if_card.value")}
          value={typeof value === "string" ? value : ""}
          onChange={({ target }) => onChange(target.value || null)}
        />
      ) : (
        <InputField
          size="lg"
          orientation="vertical"
          type="number"
          inputMode="numeric"
          min={kind === AGO ? 1 : 0}
          max={MAX_DAYS}
          aria-label={t("automation_rules.if_card.value")}
          value={days}
          onChange={({ target }) => {
            const amount = Math.min(Math.abs(Math.round(Number(target.value))), MAX_DAYS);
            onChange(toDays(kind === AGO ? Math.max(amount, 1) : amount, kind));
          }}
        />
      )}
    </div>
  );
}

const FIELDS: Record<TRuleFieldKind, (props: Props) => React.ReactNode> = {
  ids: (props) => <IdsValue {...props} />,
  choice: (props) => <ChoiceValue {...props} />,
  text: (props) => <TextValue {...props} />,
  number: (props) => <NumberValue {...props} />,
  date: (props) => <DateValue {...props} />,
  yes_no: (props) => <YesNoValue {...props} />,
};

/** What to compare with. Each kind of field has its own way to answer. */
export function ValueField(props: Props) {
  return FIELDS[props.field.kind](props);
}
