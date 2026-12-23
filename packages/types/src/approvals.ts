/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TApprovalPerson = { id: string; name: string; avatar_url: string | null };

/** A text, a number, or a text the app has to translate, such as "4 days". */
export type TApprovalFact = string | number | { text_key: string; params?: Record<string, unknown> };

/** What a request is about. The kind's own module fills this in, with keys from its texts. */
export type TApprovalCard = {
  title_key: string;
  params: Record<string, unknown>;
  url: string;
  facts: { label_key: string; value: TApprovalFact }[];
  warnings: { text_key: string; params: Record<string, unknown> }[];
};

export type TApproval = {
  id: string;
  kind: string;
  record_id: string;
  asked_at: string;
  is_late: boolean;
  person: TApprovalPerson;
  waits_for: string[];
  /** Changes along with the record, so nobody approves what they didn't see. Empty when it can't change. */
  version: string;
  card: TApprovalCard;
};

/** "all" is for admins. */
export type TApprovalScope = "mine" | "all";

export type TApprovalPage = { total: number; results: TApproval[] };

export type TApprovalCount = {
  count: number;
  /** False while nothing in the workspace asks this person for a yes. */
  is_used: boolean;
};

export type TApprovalDecision = "approved" | "sent_back";

/** Each request is decided on its own, so some can fail while others go through. */
export type TApprovalDecided = {
  decided: string[];
  failed: { id: string; code: string; error: string }[];
  error?: string;
};

export type TStandIn = {
  stand_in_id: string;
  name: string;
  /** Both days count. */
  first_day: string;
  last_day: string;
};

export type TStandInPayload = Pick<TStandIn, "stand_in_id" | "first_day" | "last_day">;

export type TApprovalKind = {
  kind: string;
  is_on: boolean;
  /** False when it always asks, because its own settings say when. */
  can_switch: boolean;
  waiting: number;
};

export type TApprovalMember = {
  member_id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  /** A user. Empty: any admin decides. */
  manager_id: string | null;
  stand_in: TStandIn | null;
};

export type TApprovalSettings = { kinds: TApprovalKind[]; people: TApprovalMember[] };
