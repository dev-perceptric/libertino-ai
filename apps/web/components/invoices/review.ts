/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const START = "#review=";

/** Where to check a row of drafts one after another. The ids are in the address, so a reload keeps the place. */
export const getReviewPath = (workspaceSlug: string, invoiceIds: string[], position = 0): string =>
  `/${workspaceSlug}/invoices/${invoiceIds[position]}/${START}${invoiceIds.join(",")}`;

/** The row someone is going through, from the part of the address behind the "#". */
export const readReview = (hash: string): string[] =>
  hash.startsWith(START) ? hash.slice(START.length).split(",").filter(Boolean) : [];
