/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// hooks
import { createOpener } from "@/hooks/create-opener";

type TNewDeal = {
  /** Who it's for, when that's known already */
  client?: { id: string; name: string };
  stageId?: string;
};

type TClosing = {
  id: string;
  name: string;
  /** The deal is won already, and only its work still has to start. */
  isWon?: boolean;
};

/** The dialogs about a deal. They're mounted once, and open from the board, the page of a deal, Your work and the command menu. */
export const newDealDialog = createOpener<TNewDeal>();
export const winWizard = createOpener<TClosing>();
export const loseDialog = createOpener<TClosing>();
