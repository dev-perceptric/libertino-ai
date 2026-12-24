/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TRecordSearchKey } from "./workspace";

/** What can come back after it was deleted, by the names the server uses. */
export const DELETED_KINDS = [
  "client",
  "client_contact",
  "deal",
  "proposal",
  "budget",
  "expense",
  "booking",
] as const satisfies readonly (TRecordSearchKey | "client_contact")[];

export type TDeletedKind = (typeof DELETED_KINDS)[number];

export type TDeletedItem = {
  id: string;
  record_type: TDeletedKind;
  record_id: string;
  name: string;
  /** What it belonged to, such as its client */
  detail: string;
  deleted_at: string;
  deleted_by: { id: string; name: string } | null;
  /** After this it's gone for good */
  until: string;
  /** Who can open the client portal again once it's back */
  people: string[];
};

export type TRestoredItem = {
  record_type: TDeletedKind;
  record_id: string;
  /** How many things that belonged to it couldn't come along */
  left_out: number;
};
