/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { clientReport } from "./client-report";
import { invoice } from "./invoice";
import { proposal } from "./proposal";
import { report } from "./report";
import { sample } from "./sample";
import type { TDocumentTemplate } from "./types";

/** Every kind of document. A new one is a file here with its texts in `texts/`, and one line below. */
// oxlint-disable-next-line @typescript-eslint/no-explicit-any -- each template has data of its own
export const TEMPLATES: Record<string, TDocumentTemplate<any>> = {
  sample,
  invoice,
  proposal,
  client_report: clientReport,
  report,
};
