/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TModuleKey } from "@plane/types";

/** The modules with something to approve. A module that brings an approval kind adds itself here. */
export const APPROVAL_MODULES: readonly TModuleKey[] = ["time_off", "time"];
