/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** What the server calls a record, a trigger, a field and so on. Modules add their own, so these stay open. */
export type TRuleAbout = string;

export type TRulePerson = { role: string } | { user: string };

export type TRuleDay = { days: number; unit: "working" | "calendar"; from: "today" | "due_date" };

export type TRuleClock = {
  every: "day" | "week" | "month";
  /** 0 is Monday */
  weekday: number;
  /** 31 means the last day in shorter months */
  day: number;
  /** 09:00, in the workspace's timezone */
  time: string;
};

export type TRuleConditionValue = string | number | boolean | string[] | { days: number } | null;

/** One comparison. An empty `field` or `op` hasn't been picked yet. */
export type TRuleCondition = { field: string; op: string; value: TRuleConditionValue };

export type TRuleJoin = "all" | "any";

/** A group inside a group holds comparisons only. */
export type TRuleInnerGroup = { join: TRuleJoin; items: TRuleCondition[] };

export type TRuleGroup = { join: TRuleJoin; items: (TRuleCondition | TRuleInnerGroup)[] };

/** The list a rule on the clock goes through: a run for each record, or one message about all of them. */
export type TRuleEach = { about: TRuleAbout; conditions: TRuleGroup; as: "each" | "list" };

/** Without a `key` it isn't picked yet. */
export type TRuleTrigger = {
  key?: string;
  days?: number | null;
  /** How much of the planned hours of a budget is used */
  percent?: number | null;
  /** In percent. Below zero is a loss */
  margin?: number | null;
  field?: string | null;
  include_bulk?: boolean;
  clock?: TRuleClock | null;
  each?: TRuleEach;
};

export type TTellAction = { do: "tell"; people: TRulePerson[]; text: string; by_email: boolean };
export type TEmailClientAction = { do: "email_client"; subject: string; text: string };
export type TChangeAction = {
  do: "change";
  state?: { id: string } | { group: string };
  people?: { how: "add" | "set"; who: TRulePerson[] };
  start_date?: TRuleDay;
  due_date?: TRuleDay;
  priority?: string;
  labels?: { how: "add" | "set"; ids: string[] };
  module?: string;
};
export type TMakeWorkItemAction = {
  do: "make_work_item";
  /** Null until someone picks one */
  project: { same: true } | { id: string } | null;
  name: string;
  text?: string;
  people?: TRulePerson[];
  due_date?: TRuleDay | null;
  priority?: string;
  labels?: string[];
};
export type TCommentAction = { do: "comment"; text: string; for_client: boolean };
export type TAskUpdateAction = { do: "ask_update" };
export type TFinishBudgetAction = { do: "finish_budget" };

export type TRuleAction =
  | TTellAction
  | TEmailClientAction
  | TChangeAction
  | TMakeWorkItemAction
  | TCommentAction
  | TAskUpdateAction
  | TFinishBudgetAction;

export type TRuleActionKind = TRuleAction["do"];

export type TRuleWhere = { is_everywhere: boolean; project_ids: string[] };

/** What a rule says. Whoever changes more than the name becomes its owner. */
export type TRuleContent = TRuleWhere & {
  name: string;
  trigger: TRuleTrigger;
  conditions: TRuleGroup;
  actions: TRuleAction[];
};

export type TRuleUser = { id: string; name: string; avatar_url: string | null };

/** `where` stands apart from the parts of the sentence: when, if, then */
export type TRulePart = "name" | "where" | "when" | "if" | "then";

export type TRuleMissing = { part: TRulePart; index: number | null; code: string; path?: number[] };

export type TRuleWarning = { code: string; index?: number; word?: string; user_id?: string; total?: number };

export type TRuleState = "on" | "off" | "paused";

export type TRuleRunState = "waiting" | "done" | "skipped" | "failed";

export type TAutomationRule = TRuleContent & {
  id: string;
  state: TRuleState;
  pause_reason: string;
  pause_detail: { missing?: TRuleMissing[] };
  owner: TRuleUser | null;
  /** How many of its projects the reader isn't in. They're never named. */
  hidden_projects: number;
  recipe: string;
  version: number;
  can_edit: boolean;
  can_switch: boolean;
  last_run: { state: TRuleRunState; at: string } | null;
};

export type TRuleVersion = {
  number: number;
  changed: string[];
  /** Null when the rule paused itself */
  made_by: TRuleUser | null;
  created_at: string;
};

/** Names for the ids in a rule. Whatever the reader can't open is left out. */
export type TRuleNames = Record<string, string>;

export type TAutomationRuleDetail = TAutomationRule & {
  names: TRuleNames;
  missing: TRuleMissing[];
  warnings: TRuleWarning[];
  /** Records that were over the line before the rule was turned on */
  left_alone: number;
  versions: TRuleVersion[];
};

export type TAutomationRules = {
  is_paused: boolean;
  can_create: boolean;
  names: TRuleNames;
  automations: TAutomationRule[];
};

export type TRuleChange = Partial<TRuleContent> & {
  version?: number;
  state?: "on" | "off";
  take_over?: true;
};

export type TNewRule = TRuleContent & { recipe?: string; state?: "on" };

export type TRuleFieldKind = "ids" | "choice" | "text" | "number" | "date" | "yes_no";

export type TRuleField = {
  key: string;
  kind: TRuleFieldKind;
  /** What the ids are of, such as "client" */
  of: string;
  choices: string[];
  can_change: boolean;
  /** Only when the rule is for one project */
  one_project: boolean;
  ops: string[];
};

export type TRuleWord = { key: string; for_client: boolean };

/** What the builder can offer for one way to start, or for one kind of list. */
export type TRuleOffer = {
  actions: TRuleActionKind[];
  roles: string[];
  words: TRuleWord[];
  fields: TRuleField[];
};

export type TRuleTriggerOption = TRuleOffer & {
  key: string;
  about: TRuleAbout | null;
  needs: string[];
  watches: string[];
  has_bulk: boolean;
};

export type TRuleListOption = TRuleOffer & { about: TRuleAbout };

export type TRuleOptions = { triggers: TRuleTriggerOption[]; lists: TRuleListOption[] };

export type TRuleMatches = { total: number; limit: number; first: string[] };

export type TRuleNote = { code: string; params: Record<string, unknown> };

export type TRuleMessage = { to: string; subject: string; text: string; left_out: string[] };

export type TRuleFieldChange = { field: string; old: string; new: string };

export type TRulePreview = TRuleNote & {
  record: { id: string; name: string } | null;
  notes: TRuleNote[];
  changes: TRuleFieldChange[];
  messages: TRuleMessage[];
};

export type TRuleTestRecord = { id: string; name: string; detail: string };

export type TRuleTestRecords = { needs_record: boolean; records: TRuleTestRecord[] };

export type TRuleChecked = { path: number[]; is_true: boolean; cannot_tell: boolean };

export type TRuleTrialStep = TRuleNote & {
  do: TRuleActionKind;
  state: "would" | "skipped" | "failed";
  notes: TRuleNote[];
  changes: TRuleFieldChange[];
  messages: TRuleMessage[];
};

export type TRuleTrial = {
  matches: boolean;
  reason: Partial<TRuleNote>;
  list_conditions: TRuleChecked[];
  conditions: TRuleChecked[];
  steps: TRuleTrialStep[];
};

export type TRuleRunStep = {
  do: TRuleActionKind;
  state: TRuleRunState;
  code: string | null;
  params: Record<string, unknown> | null;
  notes: TRuleNote[] | null;
};

export type TRuleRun = {
  id: string;
  state: TRuleRunState;
  at: string;
  record_type: string;
  record_id: string | null;
  record_name: string;
  started_by: { kind?: "event" | "mark" | "clock"; actor?: string };
  reason: Partial<TRuleNote>;
  can_retry: boolean;
  /** Only for a rule that went through a list */
  counts: Record<TRuleRunState, number> | null;
  steps: TRuleRunStep[];
};

export type TRuleRuns = { total: number; results: TRuleRun[] };

/** What a rule did with one record. An epoch is the same number as on the record's history. */
export type TRecordRun = {
  id: string;
  automation_id: string;
  name: string;
  /** The rule was deleted, so there's nothing to open */
  is_gone: boolean;
  at: string;
  epochs: number[];
  comment_ids: string[];
  steps: TRuleActionKind[];
};

/** A question of a ready-made rule, and the places in the rule where its answer goes. */
export type TRuleBlank = { key: string; paths: (string | number)[][] };

/** Its texts come as `{key}` and are filled in with the reader's language. */
export type TRuleRecipe = {
  key: string;
  about: TRuleAbout;
  is_used: boolean;
  trigger: TRuleTrigger;
  conditions: TRuleGroup;
  actions: Record<string, unknown>[];
  blanks: TRuleBlank[];
};

export type TAutomationSettings = {
  is_paused: boolean;
  paused_by: string | null;
  paused_at: string | null;
  can_change: boolean;
};
