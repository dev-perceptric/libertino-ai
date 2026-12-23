/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type {
  TRuleFieldChange,
  TRuleMissing,
  TRuleNote,
  TRuleRun,
  TRuleRunStep,
  TRuleTrialStep,
  TRuleWarning,
  TAutomationRule,
} from "@plane/types";
// local imports
import type { TRuleWriter } from "./sentence";

type TTranslate = (key: string, params?: Record<string, unknown>) => string;

const ROOT = "automation_rules";

/** A code the app doesn't know yet still gets a sentence. */
const sayOr = (t: TTranslate, key: string, fallback: string, params?: Record<string, unknown>): string => {
  const text = t(`${ROOT}.${key}`, params);
  return text === `${ROOT}.${key}` ? t(`${ROOT}.${fallback}`) : text;
};

const isText = (value: unknown): value is string => typeof value === "string";

/** Names come as a list, everything else as it is. */
const getParams = (params: Record<string, unknown> | null | undefined, writer: TRuleWriter): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(params ?? {}).map(([key, value]) => [
      key,
      Array.isArray(value) ? writer.list(value.filter(isText)) : value,
    ])
  );

/** Why a run stopped, or what's worth knowing about it. */
export const describeReason = (
  t: TTranslate,
  writer: TRuleWriter,
  reason: Partial<TRuleNote>,
  about?: string
): string => {
  const params = getParams(reason.params, writer);
  if (reason.code !== "condition") return sayOr(t, `reason.${reason.code}`, "reason.other", params);
  const field = isText(params.field) ? params.field : "";
  const value = isText(params.value) ? writer.value(field, params.value) : "";
  return t(`${ROOT}.reason.${value ? "condition" : "condition_plain"}`, { field: writer.field(field, about), value });
};

export const describeStepNote = (t: TTranslate, writer: TRuleWriter, note: TRuleNote): string =>
  sayOr(t, `step.${note.code}`, "step.unexpected", getParams(note.params, writer));

export const describeChange = (t: TTranslate, writer: TRuleWriter, change: TRuleFieldChange): string => {
  const params = {
    field: writer.field(change.field),
    old: writer.value(change.field, change.old),
    new: writer.value(change.field, change.new),
  };
  if (!change.old) return t(`${ROOT}.change_new`, params);
  return t(`${ROOT}.${change.new ? "change_line" : "change_gone"}`, params);
};

const isChange = (value: unknown): value is TRuleFieldChange =>
  typeof value === "object" && value !== null && "field" in value && "new" in value;

/** What a step changed. A step that made something has it in its name. */
export const getChanges = (step: TRuleRunStep | TRuleTrialStep): TRuleFieldChange[] => {
  if ("changes" in step) return step.changes;
  const changes = step.params?.changes;
  return Array.isArray(changes) ? changes.filter(isChange) : [];
};

/** One line that says what a step did, or why it didn't. */
export const describeStep = (t: TTranslate, writer: TRuleWriter, step: TRuleRunStep): string => {
  if (step.state === "done" && !step.code) return t(`${ROOT}.step_done.${step.do}`, getParams(step.params, writer));
  return t(`${ROOT}.do.${step.do}`);
};

export const describeStart = (t: TTranslate, run: TRuleRun): string | undefined => {
  if (run.started_by.kind === "clock") return t(`${ROOT}.runs.by_clock`);
  if (run.started_by.kind === "mark") return t(`${ROOT}.runs.by_mark`);
  return run.started_by.actor ? t(`${ROOT}.runs.by`, { name: run.started_by.actor }) : undefined;
};

export const describeMissing = (t: TTranslate, missing: TRuleMissing): string =>
  sayOr(t, `missing.${missing.code}`, "missing.other");

/** Words a client can't read are shown at the text itself, so they aren't in here. */
export const describeWarning = (t: TTranslate, warning: TRuleWarning, name?: string): string | undefined => {
  if (warning.code === "word_not_for_client") return undefined;
  return t(`${ROOT}.warning.${warning.code}`, { name: name ?? t(`${ROOT}.sentence.unknown`), total: warning.total });
};

/** Why a rule paused, and what to do about it. */
export const describePause = (t: TTranslate, rule: TAutomationRule): string => {
  if (rule.pause_reason === "owner_left" && !rule.owner) return t(`${ROOT}.paused.owner_gone`);
  return t(`${ROOT}.paused.${rule.pause_reason}`, { name: rule.owner?.name ?? t(`${ROOT}.history.someone`) });
};

/** Parts of the page, so a missing one can be brought into view. */
export const getPartId = (part: string, index?: number | null): string =>
  `rule-${part}${typeof index === "number" ? `-${index}` : ""}`;

/** Why a step didn't do all of its work, the main reason first. */
export const getStepNotes = (step: TRuleRunStep): TRuleNote[] => [
  ...(step.code ? [{ code: step.code, params: step.params ?? {} }] : []),
  ...(step.notes ?? []),
];
