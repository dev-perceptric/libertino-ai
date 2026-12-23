/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRuleCondition, TRuleField } from "@plane/types";
// local imports
import { canUseField, needsValue } from "../content";
import { useRuleThings } from "../rule-things";
import { getOpName } from "../sentence";
import { PartError } from "./part-card";
import { ValueField } from "./value-field";

type Props = {
  condition: TRuleCondition;
  fields: TRuleField[];
  about: string | undefined;
  /** Where it is, so the keyboard can find it again */
  place: string;
  error?: string;
  onChange: (condition: TRuleCondition) => void;
  onRemove: () => void;
};

/** One comparison: what to look at, how to compare it, and with what. */
export const ConditionRow = observer(function ConditionRow(props: Props) {
  const { condition, fields, about, place, error, onChange, onRemove } = props;
  // hooks
  const { t } = useTranslation();
  const { projectId, writer } = useRuleThings();
  // derived values
  const field = fields.find(({ key }) => key === condition.field);
  const isYesNo = field?.kind === "yes_no";
  const hasLockedFields = fields.some((option) => !canUseField(option, projectId));

  const pickField = (key: string | null) => {
    const picked = fields.find((option) => option.key === key);
    if (!picked || picked.key === condition.field) return;
    // With a single way to compare there's nothing to ask
    const op = picked.ops[0] ?? "";
    onChange({ field: picked.key, op, value: picked.kind === "yes_no" ? true : null });
  };

  return (
    <div
      role="group"
      data-place={place}
      aria-label={writer.condition(condition, about)}
      className="flex flex-col gap-2"
    >
      <div className="flex items-start gap-2">
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 @lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <SelectField
            size="lg"
            aria-label={t("automation_rules.if_card.field")}
            placeholder={t("automation_rules.if_card.pick_field")}
            options={fields
              .filter((option) => canUseField(option, projectId) || option.key === condition.field)
              .map(({ key }) => ({ value: key, label: writer.field(key, about) }))}
            value={condition.field || null}
            onValueChange={pickField}
          />
          {field && !isYesNo && (
            <SelectField
              size="lg"
              aria-label={t("automation_rules.if_card.op")}
              placeholder={t("automation_rules.if_card.pick_op")}
              options={field.ops.map((op) => ({
                value: op,
                label: t(`automation_rules.op.${getOpName(op, field.kind === "date")}`),
              }))}
              value={condition.op || null}
              onValueChange={(op) =>
                op && onChange({ ...condition, op, value: needsValue(op) ? condition.value : null })
              }
            />
          )}
          {field && condition.op && needsValue(condition.op) && (
            <ValueField field={field} value={condition.value} onChange={(value) => onChange({ ...condition, value })} />
          )}
        </div>
        <IconButton
          variant="ghost"
          size="lg"
          aria-label={t("automation_rules.if_card.remove")}
          icon={<Icon icon={DeleteOutline} />}
          onClick={onRemove}
        />
      </div>
      {error && <PartError>{error}</PartError>}
      {!condition.field && hasLockedFields && (
        <p className="text-caption-md-regular text-tertiary">{t("automation_rules.if_card.one_project")}</p>
      )}
    </div>
  );
});
