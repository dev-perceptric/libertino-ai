/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { AddOutline, DeleteOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRuleCondition, TRuleField, TRuleGroup, TRuleInnerGroup, TRuleJoin } from "@plane/types";
// local imports
import { countConditions, getEmptyCondition, isGroup, MAX_CONDITIONS } from "../content";
import { describeMissing } from "../notes";
import { useMissing } from "./editor-context";
import { ConditionRow } from "./condition-row";

type TShared = {
  /** The list of a clock rule has its filter under "when" */
  part: "when" | "if";
  fields: TRuleField[];
  about: string | undefined;
};

type Props = TShared & {
  group: TRuleGroup;
  addLabel: string;
  onChange: (group: TRuleGroup) => void;
};

const toJoin = (value: string | null): TRuleJoin => (value === "any" ? "any" : "all");

const replaceAt = <TItem,>(items: TItem[], index: number, item: TItem): TItem[] =>
  items.map((one, position) => (position === index ? item : one));
const removeAt = <TItem,>(items: TItem[], index: number): TItem[] => items.filter((_, position) => position !== index);

function JoinField(props: { join: TRuleJoin; onChange: (join: TRuleJoin) => void }) {
  const { join, onChange } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <div className="w-full @md:w-64">
      <SelectField
        size="lg"
        aria-label={t("automation_rules.if_card.join")}
        options={[
          { value: "all", label: t("automation_rules.if_card.all") },
          { value: "any", label: t("automation_rules.if_card.any") },
        ]}
        value={join}
        onValueChange={(value) => onChange(toJoin(value))}
      />
    </div>
  );
}

/** Comparisons that all have to be true, or one of them. A group inside it can work the other way round. */
export const ConditionsEditor = observer(function ConditionsEditor(props: Props) {
  const { part, group, fields, about, addLabel, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const missing = useMissing(part);
  // derived values
  const { items } = group;
  const isFull = countConditions(group) >= MAX_CONDITIONS;
  const setItems = (next: TRuleGroup["items"]) => onChange({ ...group, items: next });
  const errorAt = (path: number[]) => {
    const item = missing.find((one) => one.path?.join() === path.join());
    return item && describeMissing(t, item);
  };

  const renderRow = (
    condition: TRuleCondition,
    path: number[],
    set: (item: TRuleCondition) => void,
    remove: () => void
  ) => (
    <ConditionRow
      // A comparison has no id of its own, its place is what it is
      key={path.join()}
      condition={condition}
      fields={fields}
      about={about}
      error={errorAt(path)}
      onChange={set}
      onRemove={remove}
    />
  );

  const renderGroup = (inner: TRuleInnerGroup, index: number) => {
    const setInner = (next: Partial<TRuleInnerGroup>) => setItems(replaceAt(items, index, { ...inner, ...next }));
    const removeInner = (position: number) => {
      const left = removeAt(inner.items, position);
      if (left.length) setInner({ items: left });
      else setItems(removeAt(items, index));
    };
    return (
      <div
        key={index}
        role="group"
        aria-label={t("automation_rules.if_card.group")}
        className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-1 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <JoinField join={inner.join} onChange={(join) => setInner({ join })} />
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("automation_rules.if_card.remove_group")}
            icon={<Icon icon={DeleteOutline} />}
            onClick={() => setItems(removeAt(items, index))}
          />
        </div>
        {inner.items.map((condition, position) =>
          renderRow(
            condition,
            [index, position],
            (item) => setInner({ items: replaceAt(inner.items, position, item) }),
            () => removeInner(position)
          )
        )}
        <div>
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={addLabel}
            disabled={isFull}
            onClick={() => setInner({ items: [...inner.items, getEmptyCondition()] })}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {items.length > 1 && <JoinField join={group.join} onChange={(join) => onChange({ ...group, join })} />}
      {items.map((item, index) =>
        isGroup(item)
          ? renderGroup(item, index)
          : renderRow(
              item,
              [index],
              (next) => setItems(replaceAt(items, index, next)),
              () => setItems(removeAt(items, index))
            )
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={AddOutline} />}
          label={addLabel}
          disabled={isFull}
          onClick={() => setItems([...items, getEmptyCondition()])}
        />
        {Boolean(items.length) && (
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={t("automation_rules.if_card.add_group")}
            disabled={isFull}
            onClick={() =>
              setItems([...items, { join: group.join === "all" ? "any" : "all", items: [getEmptyCondition()] }])
            }
          />
        )}
      </div>
    </div>
  );
});
