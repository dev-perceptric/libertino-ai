/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TWhenUsedUp } from "@plane/types";
// local imports
import { ChoiceField } from "./choice-field";

const CHOICES: TWhenUsedUp[] = ["tell", "ask", "stop"];
const LEVELS = ["warn_first", "warn_second"] as const;

type TLevel = (typeof LEVELS)[number];

/** What happens with new time on a line that has no hours left. */
export function WhenUsedUpField(props: { value: TWhenUsedUp; onChange: (value: TWhenUsedUp) => void }) {
  const { value, onChange } = props;
  const { t } = useTranslation();

  return (
    <ChoiceField
      name="when_used_up"
      label={t("budget_limits.when.label")}
      options={CHOICES.map((choice) => ({
        value: choice,
        label: t(`budget_limits.when.${choice}`),
        description: t(`budget_limits.when.${choice}_description`),
      }))}
      value={value}
      onChange={onChange}
    />
  );
}

/** How much of a line is used when its owner hears about it. */
export function WarnAtFields(props: {
  values: Record<TLevel, string>;
  errors: Partial<Record<TLevel, string>>;
  onChange: (values: Partial<Record<TLevel, string>>) => void;
}) {
  const { values, errors, onChange } = props;
  const { t } = useTranslation();

  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="text-body-sm-medium text-primary">{t("budget_limits.warn.label")}</legend>
      <p className="mb-2 text-caption-md-regular text-tertiary">{t("budget_limits.warn.hint")}</p>
      <div className="grid grid-cols-2 gap-3">
        {LEVELS.map((level) => (
          <InputField
            key={level}
            size="lg"
            orientation="vertical"
            name={level}
            inputMode="numeric"
            autoComplete="off"
            label={t(level === "warn_first" ? "budget_limits.warn.first" : "budget_limits.warn.second")}
            value={values[level]}
            error={errors[level]}
            onChange={(e) => onChange({ [level]: e.target.value })}
          />
        ))}
      </div>
    </fieldset>
  );
}
