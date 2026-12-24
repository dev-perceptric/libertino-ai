/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type {
  TAutomationRule,
  TChangeAction,
  TRuleAction,
  TRuleActionKind,
  TRuleCondition,
  TRuleContent,
  TRuleField,
  TRuleGroup,
  TRuleInnerGroup,
  TRuleOffer,
  TRuleOptions,
  TRulePerson,
  TRuleTrigger,
  TRuleWhere,
  TRuleWord,
} from "@plane/types";

export const CLOCK = "clock";
export const MAX_DAYS = 365;
/** The numbers a start can ask for, what they can be, and what they are until someone types another one. */
export const TRIGGER_NUMBERS = {
  days: { min: 1, max: MAX_DAYS, first: 2 },
  percent: { min: 1, max: 1000, first: 80 },
  margin: { min: -100, max: 100, first: 20 },
} as const;
export type TTriggerNumber = keyof typeof TRIGGER_NUMBERS;
export const TRIGGER_NUMBER_KEYS: TTriggerNumber[] = ["days", "percent", "margin"];
export const MAX_ACTIONS = 10;
export const MAX_CONDITIONS = 20;
export const MAX_NAME = 120;
export const MAX_SUBJECT = 150;
export const MAX_TEXT = 2000;
export const MAX_WORK_ITEM_NAME = 255;

/** Fields that hold minutes. People read and type them as hours. */
const TIME_FIELDS = new Set(["minutes", "left_minutes"]);
export const isTimeField = (key: string): boolean => TIME_FIELDS.has(key);

/** Comparisons that need nothing to compare with. */
const OPS_WITHOUT_VALUE = new Set(["empty", "not_empty"]);

const ALL_ACTIONS: TRuleActionKind[] = [
  "tell",
  "email_client",
  "change",
  "make_work_item",
  "comment",
  "ask_update",
  "finish_budget",
];

/** What a rule can do. Until it's clear when it starts, that's everything one of the starts offers. */
export const getActionKinds = (offer: TRuleOffer | undefined, options: TRuleOptions): TRuleActionKind[] =>
  offer?.actions ??
  ALL_ACTIONS.filter((kind) => [...options.triggers, ...options.lists].some(({ actions }) => actions.includes(kind)));

/** Words that only some steps have, and whether a client can read them. */
const CONTACT: TRuleWord = { key: "contact", for_client: true };
const LIST: TRuleWord[] = [
  { key: "list", for_client: false },
  { key: "count", for_client: false },
];
const NEW_ITEM: TRuleWord[] = [
  { key: "new_item", for_client: false },
  { key: "new_item_link", for_client: false },
];

/** Every condition passes. */
export const getNoConditions = (): TRuleGroup => ({ join: "all", items: [] });

export const getEmptyCondition = (): TRuleCondition => ({ field: "", op: "", value: null });

const NEW_ACTIONS: { [TKind in TRuleActionKind]: () => Extract<TRuleAction, { do: TKind }> } = {
  tell: () => ({ do: "tell", people: [], text: "", by_email: false }),
  email_client: () => ({ do: "email_client", subject: "", text: "" }),
  change: () => ({ do: "change" }),
  make_work_item: () => ({
    do: "make_work_item",
    project: null,
    name: "",
    text: "",
    people: [],
    due_date: null,
    priority: "none",
    labels: [],
  }),
  comment: () => ({ do: "comment", text: "", for_client: false }),
  ask_update: () => ({ do: "ask_update" }),
  finish_budget: () => ({ do: "finish_budget" }),
};

export const getNewAction = (kind: TRuleActionKind): TRuleAction => NEW_ACTIONS[kind]();

/** Only admins can make a rule for every project. Without a project, everyone else still has to pick theirs. */
export const getNewContent = (isAdmin: boolean, projectId?: string): TRuleContent => ({
  name: "",
  is_everywhere: isAdmin && !projectId,
  project_ids: projectId ? [projectId] : [],
  trigger: {},
  conditions: getNoConditions(),
  actions: [],
});

/** Only what a rule says, to send or to compare. */
export const getContent = (rule: TRuleContent): TRuleContent => ({
  name: rule.name,
  is_everywhere: rule.is_everywhere,
  project_ids: rule.project_ids,
  trigger: rule.trigger,
  conditions: rule.conditions,
  actions: rule.actions,
});

/**
 * What a copy of a rule says. Someone who can't change the rule itself can't make another one that works in the same
 * place either, so theirs works in the project they're looking at. Undefined when there's none.
 */
export const getCopy = (rule: TAutomationRule, projectId?: string): TRuleContent | undefined => {
  if (rule.can_edit) return getContent(rule);
  return projectId ? { ...getContent(rule), is_everywhere: false, project_ids: [projectId] } : undefined;
};

export const isGroup = (item: TRuleCondition | TRuleInnerGroup): item is TRuleInnerGroup => "items" in item;

export const needsValue = (op: string): boolean => !OPS_WITHOUT_VALUE.has(op);

export const countConditions = (group: TRuleGroup): number =>
  group.items.reduce((total, item) => total + (isGroup(item) ? item.items.length : 1), 0);

export const isClock = (trigger: TRuleTrigger): boolean => trigger.key === CLOCK;

/** One message about a whole list, so there's no record of its own. */
export const isListMessage = (trigger: TRuleTrigger): boolean => isClock(trigger) && trigger.each?.as === "list";

/** Whether it's clear where a rule works. Until then there's nothing to count or to show. */
export const hasPlace = (where: TRuleWhere): boolean => where.is_everywhere || where.project_ids.length > 0;

/** The project whose states, labels and modules a rule can use. */
export const getOnlyProject = (where: TRuleWhere): string | undefined =>
  !where.is_everywhere && where.project_ids.length === 1 ? where.project_ids[0] : undefined;

export const getAbout = (trigger: TRuleTrigger, options: TRuleOptions): string | undefined =>
  (isClock(trigger) ? trigger.each?.about : options.triggers.find((option) => option.key === trigger.key)?.about) ??
  undefined;

/** What the builder can offer for this start. Undefined while there's none, or when its module is off. */
export const getOffer = (trigger: TRuleTrigger, options: TRuleOptions): TRuleOffer | undefined => {
  const start = options.triggers.find((option) => option.key === trigger.key);
  if (!isClock(trigger) || !trigger.each) return start;
  const list = options.lists.find((option) => option.about === trigger.each?.about);
  // The message goes to people, and none of them belongs to the list as a whole
  if (list && start && trigger.each.as === "list") {
    return { actions: ["tell"], roles: start.roles, words: start.words, fields: list.fields };
  }
  return list;
};

/** The words a step can use. Some come from the step itself or from one before it. */
export const getWords = (content: TRuleContent, index: number, offer: TRuleOffer | undefined): TRuleWord[] => {
  const action = content.actions[index];
  const isForClient = action?.do === "email_client";
  return [
    ...(isForClient ? [CONTACT] : []),
    ...(isListMessage(content.trigger) ? LIST : []),
    ...(offer?.words ?? []),
    ...(content.actions.slice(0, index).some((earlier) => earlier.do === "make_work_item") ? NEW_ITEM : []),
  ];
};

/** Whether a field can be used. States, labels and modules belong to one project. */
export const canUseField = (field: TRuleField, projectId: string | undefined): boolean =>
  !field.one_project || Boolean(projectId);

/** What was taken out of a rule, because it no longer fits. */
export type TRemovedParts = {
  conditions: TRuleCondition[];
  actions: TRuleAction[];
  people: TRulePerson[];
  /** States, labels and modules that were taken out of a step, as a step of their own */
  changes: TChangeAction[];
};

type TFit = {
  offer: TRuleOffer | undefined;
  /** The one project the rule is for, and the one it was for */
  projectId?: string;
  hasMoved: boolean;
};

const fitsCondition = (condition: TRuleCondition, { offer, projectId, hasMoved }: TFit): boolean => {
  if (!condition.field) return true;
  const field = offer?.fields.find((option) => option.key === condition.field);
  if (!field || (condition.op && !field.ops.includes(condition.op))) return false;
  if (!field.one_project) return true;
  return Boolean(projectId) && !(hasMoved && needsValue(condition.op));
};

const fitGroup = (group: TRuleGroup, fit: TFit): { group: TRuleGroup; removed: TRuleCondition[] } => {
  const all = group.items.flatMap((item) => (isGroup(item) ? item.items : [item]));
  const removed = all.filter((condition) => !fitsCondition(condition, fit));
  if (!removed.length) return { group, removed };
  const items = group.items
    .map((item) => (isGroup(item) ? { ...item, items: item.items.filter((inner) => fitsCondition(inner, fit)) } : item))
    .filter((item) => (isGroup(item) ? item.items.length : fitsCondition(item, fit)));
  return { group: { ...group, items }, removed };
};

const fitPeople = (people: TRulePerson[], { offer }: TFit): TRulePerson[] =>
  offer ? people.filter((person) => "user" in person || offer.roles.includes(person.role)) : people;

/** Takes out what belongs to another project, and roles this start doesn't have. */
const fitAction = (action: TRuleAction, fit: TFit): TRuleAction => {
  if (action.do === "tell") return { ...action, people: fitPeople(action.people, fit) };
  if (action.do === "make_work_item") {
    const isElsewhere = Boolean(action.project && "id" in action.project);
    return {
      ...action,
      people: fitPeople(action.people ?? [], fit),
      labels: fit.hasMoved && !isElsewhere ? [] : action.labels,
    };
  }
  if (action.do !== "change") return action;
  const { state, labels, module, people, ...rest } = action;
  const who = people ? fitPeople(people.who, fit) : [];
  return {
    ...rest,
    ...(state && !(fit.hasMoved && "id" in state) ? { state } : {}),
    ...(labels && !fit.hasMoved ? { labels } : {}),
    ...(module && !fit.hasMoved ? { module } : {}),
    ...(people && who.length ? { people: { ...people, who } } : {}),
  };
};

/** The state, labels and module a step lost. */
const getLostChange = (before: TRuleAction, after: TRuleAction): TChangeAction[] => {
  if (before.do === "make_work_item" && after.do === "make_work_item") {
    const ids = before.labels ?? [];
    return ids.length && !after.labels?.length ? [{ do: "change", labels: { how: "set", ids } }] : [];
  }
  if (before.do !== "change" || after.do !== "change") return [];
  const { state, labels, module } = before;
  const lost = {
    ...(state && !after.state ? { state } : {}),
    ...(labels?.ids.length && !after.labels ? { labels } : {}),
    ...(module && !after.module ? { module } : {}),
  };
  return Object.keys(lost).length ? [{ do: "change", ...lost }] : [];
};

const getPeople = (action: TRuleAction): TRulePerson[] => {
  if (action.do === "change") return action.people?.who ?? [];
  return "people" in action ? (action.people ?? []) : [];
};

/**
 * Takes out what no longer fits after the start or the place changed, and says what that was.
 * `before` is the rule as it was a moment ago.
 */
export const clearWhatNoLongerFits = (
  content: TRuleContent,
  before: TRuleContent,
  options: TRuleOptions
): { content: TRuleContent; removed: TRemovedParts } => {
  const offer = getOffer(content.trigger, options);
  const projectId = getOnlyProject(content);
  const fit: TFit = { offer, projectId, hasMoved: projectId !== getOnlyProject(before) };
  const conditions = fitGroup(content.conditions, fit);
  const list = content.trigger.each ? fitGroup(content.trigger.each.conditions, fit) : undefined;
  const canDo = (action: TRuleAction) => !offer || offer.actions.includes(action.do);
  const kept = content.actions.filter(canDo);
  const actions = kept.map((action) => fitAction(action, fit));
  return {
    content: {
      ...content,
      trigger:
        content.trigger.each && list
          ? { ...content.trigger, each: { ...content.trigger.each, conditions: list.group } }
          : content.trigger,
      conditions: conditions.group,
      actions,
    },
    removed: {
      conditions: [...(list?.removed ?? []), ...conditions.removed],
      actions: content.actions.filter((action) => !canDo(action)),
      people: kept.flatMap((action, index) => {
        const left = getPeople(actions[index] ?? action);
        return getPeople(action).filter((person) => !left.includes(person));
      }),
      changes: kept.flatMap((action, index) => getLostChange(action, actions[index] ?? action)),
    },
  };
};

/** Two rules say the same when their JSON is the same. An empty extra, such as no labels, is no difference. */
const withoutEmpty = (_key: string, value: unknown): unknown =>
  value === null || value === false || value === "" || (Array.isArray(value) && !value.length) ? undefined : value;

export const isSameContent = (one: TRuleContent, other: TRuleContent): boolean =>
  JSON.stringify(getContent(one), withoutEmpty) === JSON.stringify(getContent(other), withoutEmpty);

/** Whether more than the name differs. Whoever saves that becomes the owner. */
export const hasNewRule = (one: TRuleContent, other: TRuleContent): boolean =>
  !isSameContent({ ...one, name: "" }, { ...other, name: "" });

export const getBuilderPath = (workspaceSlug: string, ruleId: string, projectId?: string): string =>
  `/${workspaceSlug}/settings/automations/${ruleId}/${projectId ? `?project=${projectId}` : ""}`;

export const PRIORITIES = ["urgent", "high", "medium", "low", "none"];
