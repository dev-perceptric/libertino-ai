/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TNewRule, TRuleContent, TRuleRecipe, TRuleWhere } from "@plane/types";
// local imports
import { MAX_NAME } from "./content";

type TPath = (string | number)[];
type TTranslate = (key: string) => string;

export type TAnswers = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The value at a path in a rule. */
export const readAt = (value: unknown, [step, ...rest]: TPath): unknown => {
  if (step === undefined) return value;
  // A list is a record of its positions here
  return isRecord(value) ? readAt(value[step], rest) : undefined;
};

/** A copy of a rule with something else at a path. */
const writeAt = (value: unknown, [step, ...rest]: TPath, answer: unknown): unknown => {
  if (step === undefined) return answer;
  if (Array.isArray(value)) return value.map((item, index) => (index === step ? writeAt(item, rest, answer) : item));
  const record = isRecord(value) ? value : {};
  return { ...record, [step]: writeAt(record[step], rest, answer) };
};

/** Texts come as the key of a translation. */
const translate = (value: unknown, t: TTranslate): unknown => {
  if (Array.isArray(value)) return value.map((item) => translate(item, t));
  if (!isRecord(value)) return value;
  const { key, ...rest } = value;
  if (typeof key === "string" && key.startsWith("automation_rules.") && !Object.keys(rest).length) return t(key);
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, translate(item, t)]));
};

/** What the questions of a ready-made rule start with. */
export const getFirstAnswers = (recipe: TRuleRecipe, t: TTranslate): TAnswers =>
  Object.fromEntries(recipe.blanks.map(({ key, paths }) => [key, translate(readAt(recipe, paths[0] ?? []), t)]));

/** A ready-made rule with the answers filled in, ready to save. */
export const fillRecipe = (recipe: TRuleRecipe, where: TRuleWhere, answers: TAnswers, t: TTranslate): TNewRule => {
  const { trigger, conditions, actions } = recipe;
  const filled = recipe.blanks
    .flatMap(({ key, paths }) => paths.map((path) => ({ path, answer: answers[key] })))
    .reduce<unknown>(
      (content, { path, answer }) => writeAt(content, path, answer),
      translate({ trigger, conditions, actions }, t)
    );
  return {
    // The server keeps ready-made rules in the same shape as saved ones, and checks it again when this is sent
    ...(filled as Pick<TRuleContent, "trigger" | "conditions" | "actions">),
    is_everywhere: where.is_everywhere,
    project_ids: where.project_ids,
    name: t(`automation_rules.recipes.${recipe.key}.title`).slice(0, MAX_NAME),
    recipe: recipe.key,
  };
};
