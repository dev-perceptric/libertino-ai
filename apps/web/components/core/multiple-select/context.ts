/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createContext, useContext } from "react";
// hooks
import type { TSelectionHelper } from "@/hooks/use-multiple-select";

/** The selection of the board a card is on. Cards sit too deep to hand it down. */
export const SelectionContext = createContext<TSelectionHelper | undefined>(undefined);

export const useSelection = (): TSelectionHelper | undefined => useContext(SelectionContext);
