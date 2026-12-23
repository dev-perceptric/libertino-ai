/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { SelectField } from "@makeplane/propel/components/select-field";
import { AddOutline, CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TChangeAction } from "@plane/types";
// local imports
import { PeoplePicker, ThingPicker } from "../pickers";
import { useRuleThings } from "../rule-things";
import type { TActionProps } from "./action-fields";
import { DayField } from "./day-field";
import { useRuleEditor } from "./editor-context";
import { PartError } from "./part-card";

const STATE_GROUPS = ["backlog", "unstarted", "started", "completed", "cancelled"];
const PRIORITIES = ["urgent", "high", "medium", "low", "none"];
const GROUP = "group:";
const STATE = "id:";

type TChangeKey = Exclude<keyof TChangeAction, "do">;

/** What can be changed, what it's called, and what it starts with. */
const CHANGES: { key: TChangeKey; field: string; start: Partial<TChangeAction>; needsProject?: boolean }[] = [
  { key: "state", field: "state", start: { state: { group: "started" } } },
  { key: "people", field: "person", start: { people: { how: "add", who: [] } } },
  { key: "priority", field: "priority", start: { priority: "high" } },
  { key: "labels", field: "label", start: { labels: { how: "add", ids: [] } }, needsProject: true },
  { key: "module", field: "module", start: { module: "" }, needsProject: true },
  { key: "start_date", field: "start_date", start: { start_date: { days: 0, unit: "calendar", from: "today" } } },
  { key: "due_date", field: "due_date", start: { due_date: { days: 5, unit: "working", from: "today" } } },
];

const toHow = (value: string | null): "add" | "set" => (value === "set" ? "set" : "add");

/** Picks what to change on the work item, one field at a time. */
export const ChangeFields = observer(function ChangeFields(props: TActionProps<TChangeAction>) {
  const { action, onChange, errorOf } = props;
  // hooks
  const { t } = useTranslation();
  const { projectId, getThings, writer } = useRuleThings();
  const { offer } = useRuleEditor();
  // derived values
  const used = CHANGES.filter(({ key }) => action[key] !== undefined);
  const free = CHANGES.filter(({ key, needsProject }) => action[key] === undefined && (!needsProject || projectId));

  const remove = (key: TChangeKey) => {
    const { [key]: _removed, ...rest } = action;
    onChange(rest);
  };

  const { state, people, labels } = action;
  const states = projectId ? getThings("state") : [];
  const howField = (how: "add" | "set", kind: "to" | "labels", set: (how: "add" | "set") => void) => (
    <SelectField
      size="lg"
      aria-label={t("automation_rules.then_card.how")}
      options={[
        { value: "add", label: t(`automation_rules.then_card.add_${kind}`) },
        { value: "set", label: t(`automation_rules.then_card.replace${kind === "labels" ? "_labels" : ""}`) },
      ]}
      value={how}
      onValueChange={(value) => set(toHow(value))}
    />
  );

  const fields: Record<TChangeKey, () => ReactNode> = {
    state: () => (
      <SelectField
        size="lg"
        label={writer.field("state")}
        options={[
          {
            key: "groups",
            label: writer.field("state_group"),
            options: STATE_GROUPS.map((group) => ({
              value: `${GROUP}${group}`,
              label: writer.value("state_group", group),
            })),
          },
          {
            key: "states",
            label: writer.field("state"),
            options: [
              ...states,
              ...(state && "id" in state && !states.some(({ id }) => id === state.id)
                ? [{ id: state.id, name: t("automation_rules.sentence.unknown") }]
                : []),
            ].map(({ id, name }) => ({ value: `${STATE}${id}`, label: name })),
          },
        ]}
        value={state && ("id" in state ? `${STATE}${state.id}` : `${GROUP}${state.group}`)}
        onValueChange={(value) =>
          value &&
          onChange({
            ...action,
            state: value.startsWith(STATE) ? { id: value.slice(STATE.length) } : { group: value.slice(GROUP.length) },
          })
        }
        error={errorOf("state")}
      />
    ),
    people: () =>
      people && (
        <div className="flex flex-col gap-2">
          <PeoplePicker
            label={writer.field("person")}
            roles={offer?.roles ?? []}
            value={people.who}
            onChange={(who) => onChange({ ...action, people: { ...people, who } })}
            error={errorOf("person")}
          />
          {howField(people.how, "to", (how) => onChange({ ...action, people: { ...people, how } }))}
        </div>
      ),
    priority: () => (
      <SelectField
        size="lg"
        label={writer.field("priority")}
        options={PRIORITIES.map((priority) => ({ value: priority, label: writer.value("priority", priority) }))}
        value={action.priority}
        onValueChange={(priority) => priority && onChange({ ...action, priority })}
      />
    ),
    labels: () =>
      labels && (
        <div className="flex flex-col gap-2">
          <ThingPicker
            label={writer.field("label")}
            things={getThings("label")}
            value={labels.ids}
            onChange={(ids) => onChange({ ...action, labels: { ...labels, ids } })}
            error={errorOf("label")}
          />
          {howField(labels.how, "labels", (how) => onChange({ ...action, labels: { ...labels, how } }))}
        </div>
      ),
    module: () => (
      <ThingPicker
        isSingle
        label={writer.field("module")}
        things={getThings("module")}
        value={action.module ? [action.module] : []}
        onChange={([module]) => onChange({ ...action, module: module ?? "" })}
        error={errorOf("module")}
      />
    ),
    start_date: () => (
      <DayField
        label={writer.field("start_date")}
        value={action.start_date}
        onChange={(start_date) => start_date && onChange({ ...action, start_date })}
      />
    ),
    due_date: () => (
      <DayField
        label={writer.field("due_date")}
        value={action.due_date}
        onChange={(due_date) => due_date && onChange({ ...action, due_date })}
      />
    ),
  };

  const nothingYet = errorOf("nothing_to_change");

  return (
    <>
      {used.map(({ key, field }) => (
        <div key={key} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{fields[key]()}</div>
          <div className="pt-6">
            <IconButton
              variant="ghost"
              size="lg"
              aria-label={`${t("automation_rules.action.remove")}: ${writer.field(field)}`}
              icon={<Icon icon={CloseOutline} />}
              onClick={() => remove(key)}
            />
          </div>
        </div>
      ))}
      {nothingYet && <PartError>{nothingYet}</PartError>}
      {Boolean(free.length) && (
        <div>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AddOutline} />}
                  label={t("automation_rules.then_card.change_add")}
                />
              }
            />
            <MenuContent side="bottom" align="start">
              {free.map(({ key, field, start }) => (
                <MenuItem
                  key={key}
                  label={writer.field(field)}
                  onClick={() => onChange({ ...action, ...start })}
                />
              ))}
            </MenuContent>
          </Menu>
        </div>
      )}
    </>
  );
});
