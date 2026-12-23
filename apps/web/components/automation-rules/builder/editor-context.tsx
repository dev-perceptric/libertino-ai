/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createContext, useContext } from "react";
// plane imports
import type { TRuleContent, TRuleMissing, TRuleOffer, TRuleOptions, TRulePart, TRuleWarning } from "@plane/types";

export type TRuleEditor = {
  /** The rule as it's being written */
  content: TRuleContent;
  /** `fits` is false when the start or the place changed, so parts that no longer fit have to go. */
  change: (content: TRuleContent, fits?: boolean) => void;
  options: TRuleOptions;
  offer: TRuleOffer | undefined;
  about: string | undefined;
  missing: TRuleMissing[];
  /** Why it can't be saved for this place */
  whereError?: string;
  /** Only for the rule as it was saved */
  warnings: TRuleWarning[];
  /** Set once the rule is saved, and still starts the same way in the same place */
  ruleId?: string;
  /** The record that previews are made with. Without one it's the newest. */
  recordId?: string;
  setRecordId: (id: string | undefined) => void;
};

const RuleEditorContext = createContext<TRuleEditor | undefined>(undefined);

export const RuleEditorProvider = RuleEditorContext.Provider;

/** The rule that's being written, for every card of the builder. */
export const useRuleEditor = (): TRuleEditor => {
  const editor = useContext(RuleEditorContext);
  if (!editor) throw new Error("useRuleEditor needs a RuleEditorProvider around it");
  return editor;
};

/** What's missing at one place of the rule. */
export const useMissing = (part: TRulePart, index?: number): TRuleMissing[] => {
  const { missing } = useRuleEditor();
  return missing.filter((item) => item.part === part && (index === undefined || item.index === index));
};
