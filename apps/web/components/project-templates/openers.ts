/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// hooks
import { createOpener } from "@/hooks/create-opener";

/** Menus open these. The wizards themselves are mounted once, in `ProjectWizards`. */
export const saveTemplateWizard = createOpener<{ projectId: string }>();
export const copyProjectWizard = createOpener<{ projectId: string }>();
