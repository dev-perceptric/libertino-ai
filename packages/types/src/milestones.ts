/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TMilestoneState = "planned" | "done";

/** A client in the project. `people` is how many of them have joined the portal. */
export type TProjectClient = { id: string; name: string; people: number };

export type TMilestoneWorkItem = { id: string; key: string; name: string; is_done: boolean };

export type TMilestone = {
  id: string;
  name: string;
  /** A plain day, such as "2027-01-12". */
  date: string;
  color: string;
  state: TMilestoneState;
  /** The client who sees it in their portal. Empty: only the team does. */
  company_id: string | null;
  company_name: string | null;
  work: { done: number; total: number };
  items: TMilestoneWorkItem[];
  /** All linked work is finished, so someone has to say if the milestone is done. */
  asks_done: boolean;
};

export type TProjectMilestones = {
  can_edit: boolean;
  clients: TProjectClient[];
  /** By date. */
  milestones: TMilestone[];
};

export type TMilestonePayload = Pick<TMilestone, "name" | "date" | "color" | "company_id"> & {
  work_item_ids: string[];
};

export type TMilestoneChange = Partial<TMilestonePayload> & {
  state?: TMilestoneState;
  /** The answer "Not yet" to whether it's done. */
  not_done_yet?: boolean;
  /** Email the client about the new date, with the reason in it. */
  tell_client?: boolean;
  reason?: string;
};

/** What a client sees of one project, by date. */
export type TPortalMilestones = {
  project_name: string;
  company_name: string;
  milestones: (Pick<TMilestone, "id" | "name" | "date" | "color"> & { is_done: boolean; is_next: boolean })[];
};
