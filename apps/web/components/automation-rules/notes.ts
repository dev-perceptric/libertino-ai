/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type {
  TRuleActionKind,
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
import { asWord } from "./words";

type TTranslate = (key: string, params?: Record<string, unknown>) => string;

const ROOT = "automation_rules";

/** A code the app doesn't know yet still gets a sentence. */
const sayOr = (t: TTranslate, key: string, fallback: string, params?: Record<string, unknown>): string => {
  const text = t(`${ROOT}.${key}`, params);
  return text === `${ROOT}.${key}` ? t(`${ROOT}.${fallback}`) : text;
};

const isText = (value: unknown): value is string => typeof value === "string";

/** Days in a note, and the field each of them belongs to. */
const DAYS: Record<string, string | undefined> = { start: "start_date", due: "due_date" };
const WORDS = "words";

/** Names and words come as a list, days as "2026-12-23", and everything else as it is. */
const getParams = (
  params: Record<string, unknown> | null | undefined,
  writer: TRuleWriter
): Record<string, unknown> => {
  const write = (key: string, value: unknown) => {
    if (Array.isArray(value)) {
      const texts = value.filter(isText);
      return writer.list(key === WORDS ? texts.map(asWord) : texts);
    }
    const field = DAYS[key];
    return field && isText(value) ? writer.value(field, value) : value;
  };
  return Object.fromEntries(Object.entries(params ?? {}).map(([key, value]) => [key, write(key, value)]));
};

/** Why a run stopped, or what's worth knowing about it. */
export const describeReason = (
  t: TTranslate,
  writer: TRuleWriter,
  reason: Partial<TRuleNote>,
  about?: string
): string => {
  const params = getParams(reason.params, writer);
  const key = isText(params.field) ? params.field : "";
  const field = key && writer.field(key, about);
  if (reason.code !== "condition") return sayOr(t, `reason.${reason.code}`, "reason.other", { ...params, field });
  const value = isText(params.value) ? writer.value(key, params.value) : "";
  return t(`${ROOT}.reason.${value ? "condition" : "condition_plain"}`, { field, value });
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
  if (step.state === "done" && !step.code) {
    // It was made in a project the reader isn't in, so it comes without its name
    const isHidden = step.do === "make_work_item" && !step.params?.name;
    return t(`${ROOT}.step_done.${step.do}${isHidden ? "_hidden" : ""}`, getParams(step.params, writer));
  }
  return t(`${ROOT}.do.${step.do}`);
};

export const describeStart = (t: TTranslate, run: TRuleRun): string | undefined => {
  if (run.started_by.kind === "clock") return t(`${ROOT}.runs.by_clock`);
  if (run.started_by.kind === "mark") return t(`${ROOT}.runs.by_mark`);
  return run.started_by.actor ? t(`${ROOT}.runs.by`, { name: run.started_by.actor }) : undefined;
};

export const describeMissing = (t: TTranslate, missing: TRuleMissing): string =>
  sayOr(t, `missing.${missing.code}`, "missing.other");

/** Words a client can't read are shown at the text itself. Only the name of new work doesn't say so there. */
export const describeWarning = (
  t: TTranslate,
  warning: TRuleWarning,
  { name, step }: { name?: string; step?: TRuleActionKind } = {}
): string | undefined => {
  const word = warning.word && asWord(warning.word);
  if (warning.code === "word_not_for_client")
    return step === "make_work_item" ? t(`${ROOT}.warning.name_for_client`, { word }) : undefined;
  if (word) return t(`${ROOT}.warning.${warning.code}`, { word });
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
