/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { Icon } from "@makeplane/propel/components/icon";
import { MembersOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TRulePerson } from "@plane/types";
import { getFileURL } from "@plane/utils";
// hooks
import { useMember } from "@/hooks/store/use-member";
// local imports
import { useRuleThings } from "./rule-things";
import type { TThing } from "./rule-things";

/** Picks more than this many go behind a "+3". */
const VISIBLE_PICKS = 3;

const getId = (thing: TThing) => thing.id;
const getName = (thing: TThing) => thing.name;

type TShared = {
  /** Shown above the field. Without `isLabelHidden` */
  label: string;
  isLabelHidden?: boolean;
  placeholder?: string;
  hint?: ReactNode;
  error?: ReactNode;
};

type TThingPickerProps = TShared & {
  things: TThing[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Only one can be picked. */
  isSingle?: boolean;
};

const useLabelProps = ({ label, isLabelHidden }: TShared) => (isLabelHidden ? { "aria-label": label } : { label });

/** Picks records by name. What the reader can't open stays picked, without its name. */
export const ThingPicker = observer(function ThingPicker(props: TThingPickerProps) {
  const { things, value, onChange, isSingle, placeholder, hint, error } = props;
  // context
  const { nameOf } = useRuleThings();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const labelProps = useLabelProps(props);
  const known = new Set(things.map(getId));
  const items = [
    ...things,
    ...value
      .filter((id) => !known.has(id))
      .map((id) => ({ id, name: nameOf(id) ?? t("automation_rules.sentence.unknown") })),
  ];
  const shared = {
    ...labelProps,
    size: "lg" as const,
    items,
    getItemValue: getId,
    getItemLabel: getName,
    placeholder: placeholder ?? t("automation_rules.if_card.pick_value"),
    searchLabel: t("automation_rules.if_card.search"),
    empty: t("automation_rules.if_card.no_results"),
    hint,
    error,
  };

  if (isSingle)
    return (
      <ComboboxField<string, TThing>
        {...shared}
        value={value[0] ?? null}
        onValueChange={(id) => onChange(id ? [id] : [])}
      />
    );

  return (
    <ComboboxField<string, TThing>
      {...shared}
      multiple
      value={value}
      onValueChange={onChange}
      maxVisible={VISIBLE_PICKS}
      overflowLabel={(count) => t("automation_rules.if_card.more_values", { count })}
      selectAllLabel={t("automation_rules.if_card.select_all")}
    />
  );
});

const ROLE = "role:";
const USER = "user:";

const toKey = (person: TRulePerson) => ("role" in person ? `${ROLE}${person.role}` : `${USER}${person.user}`);
const toPerson = (key: string): TRulePerson =>
  key.startsWith(ROLE) ? { role: key.slice(ROLE.length) } : { user: key.slice(USER.length) };

type TPeoplePickerProps = TShared & {
  /** Such as "whoever is assigned". Which ones there are depends on how the rule starts. */
  roles: string[];
  value: TRulePerson[];
  onChange: (people: TRulePerson[]) => void;
};

/** Picks people by name or by what they do in the project. */
export const PeoplePicker = observer(function PeoplePicker(props: TPeoplePickerProps) {
  const { roles, value, onChange, placeholder, hint, error } = props;
  // context
  const { getThings, writer } = useRuleThings();
  // store hooks
  const { getUserDetails } = useMember();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const labelProps = useLabelProps(props);
  const offered = [
    ...roles.map((role): TRulePerson => ({ role })),
    ...getThings("person").map(({ id }): TRulePerson => ({ user: id })),
  ];
  const known = new Set(offered.map(toKey));
  const items = [...offered, ...value.filter((person) => !known.has(toKey(person)))].map((person) => ({
    id: toKey(person),
    name: writer.person(person),
  }));

  return (
    <ComboboxField<string, TThing>
      {...labelProps}
      size="lg"
      multiple
      items={items}
      getItemValue={getId}
      getItemLabel={getName}
      getItemProps={({ id, name }) => {
        const person = toPerson(id);
        if ("role" in person) return { icon: <Icon icon={MembersOutline} tint="secondary" /> };
        const avatar = getUserDetails(person.user)?.avatar_url;
        return {
          icon: <Avatar size="xs" src={avatar ? getFileURL(avatar) : undefined} alt="" fallback={name.charAt(0)} />,
        };
      }}
      value={value.map(toKey)}
      onValueChange={(keys) => onChange(keys.map(toPerson))}
      maxVisible={VISIBLE_PICKS}
      overflowLabel={(count) => t("automation_rules.if_card.more_values", { count })}
      selectAllLabel={t("automation_rules.if_card.select_all")}
      placeholder={placeholder ?? t("automation_rules.then_card.pick_people")}
      searchLabel={t("automation_rules.then_card.search_people")}
      empty={t("automation_rules.then_card.no_people")}
      hint={hint}
      error={error}
    />
  );
});
