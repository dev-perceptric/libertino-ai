/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TEvery, TExtraHours, TUnusedHours } from "@plane/types";
// local imports
import { ChoiceField } from "../choice-field";

export type THoursRules = { unused: TUnusedHours; unused_lasts: number | null; extra: TExtraHours };

const UNUSED: TUnusedHours[] = ["end", "roll_over", "roll_over_for"];
const EXTRA: TExtraHours[] = ["given_away", "billed", "from_next"];
const LASTS = [1, 2, 3];

/** What happens with hours a client doesn't use, and with the ones over what was agreed. */
export function HoursRules(props: {
  every: TEvery;
  rules: THoursRules;
  onChange: (rules: Partial<THoursRules>) => void;
}) {
  const { every, rules, onChange } = props;
  const { t } = useTranslation();

  return (
    <>
      <div className="flex flex-col gap-3">
        <ChoiceField
          name="unused"
          label={t("retainers.rules.unused")}
          options={UNUSED.map((value) => ({
            value,
            label: t(`retainers.rules.${value}`),
            description: t(`retainers.rules.${value}_description`, { every }),
          }))}
          value={rules.unused}
          onChange={(unused) =>
            onChange({ unused, unused_lasts: unused === "roll_over_for" ? (rules.unused_lasts ?? 1) : null })
          }
        />
        {rules.unused === "roll_over_for" && (
          <SelectField
            size="lg"
            width="fit"
            label={t("retainers.rules.lasts")}
            options={LASTS.map((count) => ({
              value: String(count),
              label: t("retainers.rules.lasts_count", { every, count }),
            }))}
            value={String(rules.unused_lasts ?? 1)}
            onValueChange={(value) => onChange({ unused_lasts: Number(value ?? 1) })}
          />
        )}
      </div>
      <ChoiceField
        name="extra"
        label={t("retainers.rules.extra")}
        options={EXTRA.map((value) => ({
          value,
          label: t(`retainers.rules.${value}`, { every }),
          description: t(`retainers.rules.${value}_description`, { every }),
        }))}
        value={rules.extra}
        onChange={(extra) => onChange({ extra })}
      />
    </>
  );
}
