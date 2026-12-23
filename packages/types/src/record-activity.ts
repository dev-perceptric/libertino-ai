/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TActivityValue = string | number | boolean | null | { id: string; name: string } | TActivityValue[];

export type TRecordActivity = {
  id: string;
  /** Rows with the same one are one change. */
  event_id: string;
  verb: string;
  /** Empty for verbs without fields, such as "created". */
  field: string;
  old: TActivityValue;
  new: TActivityValue;
  /** Empty when nobody did it, such as a daily task. */
  actor: { id: string; name: string; avatar_url: string | null } | null;
  at: string;
  source: "app" | "api" | "bulk" | "import" | "template" | "rule";
};

export type TRecordActivityPage = { total: number; results: TRecordActivity[] };
