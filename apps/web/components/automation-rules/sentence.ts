/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TChangeAction,
  TRuleAction,
  TRuleCondition,
  TRuleConditionValue,
  TRuleContent,
  TRuleDay,
  TRuleGroup,
  TRuleInnerGroup,
  TRuleJoin,
  TRulePerson,
  TRuleTrigger,
} from "@plane/types";
import { getDate } from "@plane/utils";
// components
import { getIntlLocale, useDuration } from "@/components/time-tracking/helper";
// local imports
import { isClock, isGroup, isTimeField, needsValue } from "./content";

type TTranslate = (key: string, params?: Record<string, unknown>) => string;
export type TNameOf = (id: string) => string | undefined;

const ROOT = "automation_rules";
/** Months with fewer days use their last one. */
const LAST_DAY_OF_MONTH = 31;
/** Fields whose values are texts of ours. */
const FIELDS_WITH_CHOICES = new Set([
  "priority",
  "health",
  "state_group",
  "invoice_kind",
  "invoice_state",
  "budget_kind",
  "budget_state",
]);
/** Fields whose values are days. The server sends them as "2026-12-23". */
const DATE_FIELDS = new Set([
  "start_date",
  "due_date",
  "completed_at",
  "created_at",
  "last_update",
  "date",
  "expected_close",
  "ends_on",
]);
/** A day isn't more or less than another one, it comes after or before it. */
const DATE_OPS: Record<string, string | undefined> = { more: "after", less: "before" };

// A day as the server writes it. Matches "2026-12-23"; rejects "23-12-2026" and "2026-12".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&flags=gm&testString=2026-12-23%0A23-12-2026%0A2026-12
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** How a comparison is called for this kind of field. */
export const getOpName = (op: string, isDate: boolean): string => (isDate ? DATE_OPS[op] : undefined) ?? op;

export type TRuleSentence = { when: string; each?: string; conditions?: string; actions: string[] };

export type TRuleWriter = {
  field: (key: string, about?: string) => string;
  /** A name for a value of a field, as the server or a rule has it */
  value: (field: string, value: string) => string;
  person: (person: TRulePerson) => string;
  people: (people: TRulePerson[]) => string;
  /** "Ann, Bob and Cleo" */
  list: (names: string[], join?: TRuleJoin) => string;
  day: (day: TRuleDay) => string;
  when: (trigger: TRuleTrigger) => string;
  condition: (condition: TRuleCondition, about?: string) => string;
  group: (group: TRuleGroup | TRuleInnerGroup, about?: string) => string;
  /** What a step changes, one line for each */
  changes: (action: TChangeAction) => string[];
  action: (action: TRuleAction) => string;
  sentence: (content: Pick<TRuleContent, "trigger" | "conditions" | "actions">, about?: string) => TRuleSentence;
};

type TParts = { t: TTranslate; locale: string; duration: (minutes: number) => string; nameOf: TNameOf };

/** Every part is a whole phrase, so each language can keep its own order of words. */
export const createWriter = ({ t, locale, duration, nameOf }: TParts): TRuleWriter => {
  const say = (key: string, params?: Record<string, unknown>) => t(`${ROOT}.${key}`, params);
  /** A text that not every trigger or field has. */
  const sayIfKnown = (key: string, params?: Record<string, unknown>) => {
    const text = say(key, params);
    return text === `${ROOT}.${key}` ? undefined : text;
  };
  const formats = {
    all: new Intl.ListFormat(locale, { type: "conjunction" }),
    any: new Intl.ListFormat(locale, { type: "disjunction" }),
  };
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const timeFormat = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
  const percentFormat = new Intl.NumberFormat(locale, { style: "percent" });
  const blank = say("sentence.blank");

  const list = (names: string[], join: TRuleJoin = "all") => formats[join].format(names) || blank;
  const field = (key: string, about?: string) =>
    (about ? sayIfKnown(`field_of.${about}.${key}`) : undefined) ?? say(`field.${key}`);
  const named = (id: string) => nameOf(id) ?? say("sentence.unknown");

  const date = (item: string | { days: number }) => {
    if (typeof item === "string") {
      const day = getDate(item);
      return day ? dateFormat.format(day) : blank;
    }
    if (!item.days) return say("day.today");
    return say(item.days < 0 ? "day.ago" : "day.ahead", { days: Math.abs(item.days) });
  };

  const value = (key: string, item: string) => {
    if (FIELDS_WITH_CHOICES.has(key)) return sayIfKnown(`choice.${item}`) ?? item;
    return DATE_FIELDS.has(key) && DAY_PATTERN.test(item) ? date(item) : item;
  };

  const operand = (key: string, item: TRuleConditionValue): string => {
    if (Array.isArray(item)) {
      const names = item.map((one) => (FIELDS_WITH_CHOICES.has(key) ? value(key, one) : named(one)));
      return list(names, "any");
    }
    if (typeof item === "boolean") return say(item ? "yes" : "no");
    if (typeof item === "number") return isTimeField(key) ? duration(item) : item.toLocaleString(locale);
    if (item === null || item === "") return blank;
    if (typeof item === "object") return date(item);
    return DAY_PATTERN.test(item) ? date(item) : item;
  };

  const condition = (item: TRuleCondition, about?: string) => {
    if (!item.field) return blank;
    const name = field(item.field, about);
    if (!item.op) return `${name} ${blank}`;
    if (!needsValue(item.op)) return say(`condition.${item.op}`, { field: name });
    const key = typeof item.value === "boolean" ? "yes_no" : getOpName(item.op, DATE_FIELDS.has(item.field));
    return say(`condition.${key}`, { field: name, value: operand(item.field, item.value) });
  };

  const group = (parts: TRuleGroup | TRuleInnerGroup, about?: string): string =>
    list(
      parts.items.map((item) => {
        if (!isGroup(item)) return condition(item, about);
        // Two ways of joining in one sentence need brackets to stay clear
        return item.items.length > 1 && item.join !== parts.join ? `(${group(item, about)})` : group(item, about);
      }),
      parts.join
    );

  const time = (at: string) => timeFormat.format(new Date(`2000-01-01T${at}`));

  const clock = ({ clock: at }: TRuleTrigger) => {
    if (!at) return say("when.clock");
    const params = { time: time(at.time), day: at.day };
    if (at.every === "week") return say(`clock.week.${at.weekday}`, params);
    if (at.every === "month") return say(at.day === LAST_DAY_OF_MONTH ? "clock.month_end" : "clock.month", params);
    return say("clock.day", params);
  };

  const when = (trigger: TRuleTrigger) => {
    if (!trigger.key) return say("sentence.no_when");
    if (isClock(trigger)) return clock(trigger);
    const name = sayIfKnown(`when.${trigger.key}`) ?? say("sentence.unknown");
    if (trigger.field) return say("when_field", { when: name, field: field(trigger.field) });
    const { percent, margin } = trigger;
    // Zero is a margin too
    if (typeof percent === "number")
      return sayIfKnown(`when_number.${trigger.key}`, { percent: percentFormat.format(percent / 100) }) ?? name;
    if (typeof margin === "number")
      return sayIfKnown(`when_number.${trigger.key}`, { margin: percentFormat.format(margin / 100) }) ?? name;
    if (!trigger.days) return name;
    return sayIfKnown(`when_days.${trigger.key}`, { days: trigger.days }) ?? name;
  };

  const each = ({ each: every }: TRuleTrigger) => {
    if (!every) return undefined;
    const name = sayIfKnown(`each.${every.about}`) ?? say("sentence.unknown");
    const which = every.conditions.items.length ? group(every.conditions, every.about) : blank;
    return say("each_which", { each: every.as === "list" ? say("each_list", { each: name }) : name, which });
  };

  const person = (who: TRulePerson) => ("role" in who ? say(`role.${who.role}`) : named(who.user));
  const people = (who: TRulePerson[]) => list(who.map(person));
  const day = ({ days, unit, from }: TRuleDay) =>
    say(`day.${from}_${unit}${days < 0 ? "_before" : ""}`, { days: Math.abs(days) });

  const changes = (action: TChangeAction): string[] => {
    const line = (key: string, text: string, how?: string) =>
      say(how === "add" ? "then.add_value" : "then.value", { field: field(key), value: text });
    const { state, people: who, labels, module, priority, start_date, due_date } = action;
    return [
      state && line("state", "id" in state ? named(state.id) : value("state_group", state.group)),
      who && line("person", people(who.who), who.how),
      priority && line("priority", value("priority", priority)),
      labels && line("label", list(labels.ids.map(named)), labels.how),
      module && line("module", named(module)),
      start_date && line("start_date", day(start_date)),
      due_date && line("due_date", day(due_date)),
    ].filter((part): part is string => Boolean(part));
  };

  const actions: { [TKind in TRuleAction["do"]]: (action: Extract<TRuleAction, { do: TKind }>) => string } = {
    tell: (action) => say(action.by_email ? "then.tell_by_email" : "then.tell", { people: people(action.people) }),
    email_client: (action) => say("then.email_client", { subject: action.subject || blank }),
    change: (action) => say("then.change", { changes: changes(action).join("; ") || blank }),
    make_work_item: (action) => say("then.make_work_item", { name: action.name || blank }),
    comment: (action) => say(action.for_client ? "then.comment_client" : "then.comment_team"),
    ask_update: () => say("do.ask_update"),
    finish_budget: () => say("do.finish_budget"),
  };
  // The key and the action come from the same object, which TypeScript can't follow across the lookup
  const action = (item: TRuleAction) => (actions[item.do] as (one: TRuleAction) => string)(item);

  return {
    field,
    value,
    person,
    people,
    list,
    day,
    when,
    condition,
    group,
    changes,
    action,
    sentence: (content, about) => ({
      when: when(content.trigger),
      each: each(content.trigger),
      conditions: content.conditions.items.length ? group(content.conditions, about) : undefined,
      actions: content.actions.map(action),
    }),
  };
};

/** Turns a rule into sentences in the reader's language. */
export const useRuleWriter = (nameOf: TNameOf): TRuleWriter => {
  const { t, currentLocale } = useTranslation();
  const duration = useDuration();
  return createWriter({ t, locale: getIntlLocale(currentLocale), duration, nameOf });
};
