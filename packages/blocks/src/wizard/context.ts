/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createContext, useContext } from "react";

type TWizardStepContext = {
  /** Ids of the question, its description and its error, for the field that answers it. */
  titleId: string;
  descriptionId: string | undefined;
  errorId: string | undefined;
  /** Go to the next question once the picked answer had a moment to show. Does nothing on the last one. */
  advance: () => void;
};

export const WizardStepContext = createContext<TWizardStepContext | null>(null);

export const useWizardStep = () => {
  const context = useContext(WizardStepContext);
  if (!context) throw new Error("Wizard fields must be used inside a Wizard");
  return context;
};
