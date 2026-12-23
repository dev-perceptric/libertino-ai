/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TClientContactSwitch, TClientStage } from "./client-portal";

export type TContactPortal = "none" | "invited" | "joined";

/** Someone the agency knows: at a client, at a lead, or at no company yet. */
export type TContact = Record<TClientContactSwitch, boolean> & {
  id: string;
  name: string;
  email: string;
  job_title: string;
  phone: string;
  /** Missing for a reader who sees no amounts */
  note?: string;
  company: { id: string; name: string; stage: TClientStage } | null;
  portal: TContactPortal;
  can_edit: boolean;
  can_invite: boolean;
};

export type TContactPayload = {
  name: string;
  email: string;
  company_id: string | null;
  job_title: string;
  phone: string;
  note: string;
};

export type TContactStage = TClientStage | "none";

export type TContactQuery = {
  search?: string;
  /** With commas in between */
  stage?: string;
  company?: string;
};

export type TContacts = { results: TContact[]; total: number; can_add: boolean };

/** What goes when a person is removed, and what has to stay. */
export type TPersonRemoval = {
  contacts: number;
  comments: number;
  requests: number;
  stays: { kind: string; count: number }[];
  /** They're also on the team, and that account stays. */
  is_colleague: boolean;
};
