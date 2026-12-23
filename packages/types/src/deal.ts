/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBudgetKind } from "./budget";
import type { TClientStage } from "./client-portal";

export type TDealState = "open" | "won" | "lost";

/** Someone on the team, by name. */
export type TDealPerson = { id: string; name: string; avatar_url: string | null };

/** A stage or reason that comes with the app has a key and no name, and the app knows it in every language. */
export type TNamedByKey = { id: string; key: string; name: string };

export type TDealStage = TNamedByKey & {
  color: string;
  chance: number;
  kind: TDealState;
  /** A deal moves here once its proposal is sent. */
  takes_sent: boolean;
  /** Deals in it, the ones the reader can't open included */
  count: number;
};

export type TDealStages = { can_edit: boolean; stages: TDealStage[] };

export type TDealStagePayload = { name: string; color: string; chance: number };

export type TLostReason = TNamedByKey & { is_archived: boolean; is_used: boolean };

export type TLostReasons = { can_edit: boolean; reasons: TLostReason[] };

/** Money as text, with the cents of the currency. */
export type TDealTotal = { currency: string; amount: string };

/** What a deal is worth, and where that comes from. */
export type TDealValue = {
  currency: string;
  kind: TBudgetKind;
  /** Of a retainer. Empty with an open end */
  months: number | null;
  /** Of a retainer it's one month. Empty without a value */
  amount: string | null;
  /** Empty with an open end */
  total: string | null;
  /** What totals and sorting use. An open end counts as 12 months */
  counts_as: string | null;
  value_comes_from: "services" | "rough" | "";
  /** Hours as they come are on top of the value. */
  has_open_hours: boolean;
};

export type TDeal = TDealValue & {
  id: string;
  name: string;
  state: TDealState;
  stage_id: string;
  days_in_stage: number;
  client: { id: string; name: string; stage: TClientStage; can_open: boolean };
  owner: (TDealPerson & { has_left: boolean }) | null;
  /** Percent */
  chance: number;
  /** Typed by hand, until the deal moves */
  has_own_chance: boolean;
  /** YYYY-MM-DD */
  expected_close: string | null;
  is_late: boolean;
  next_step: { id: string; text: string; due_on: string | null; is_late: boolean; person_name: string } | null;
  can_edit: boolean;
};

export type TDealStep = {
  id: string;
  text: string;
  person: { id: string; name: string } | null;
  due_on: string | null;
  is_late: boolean;
  done_at: string | null;
  /** The app adds this one after a win. */
  kind: "" | "start_work";
  /** Tick it off, or change it */
  can_edit: boolean;
};

export type TDealDetail = TDeal & {
  /** The services and prices are on this budget. */
  budget_id: string;
  rough_value: string | null;
  /** Where it came from */
  source: string;
  opened_on: string;
  closed_at: string | null;
  started_at: string | null;
  main_contact: { id: string; name: string; email: string } | null;
  people: TDealPerson[];
  steps: TDealStep[];
  project: { id: string; name: string } | null;
  lost_reason: TNamedByKey | null;
  lost_note: string;
  /** With a project or time behind it, the client can't change anymore. */
  client_is_fixed: boolean;
  /** The project is being built from a template right now. */
  start_job: { id: string; is_mine: boolean } | null;
  can_set_owner: boolean;
  can_reopen: boolean;
  budget_can_open: boolean;
};

export type TNewDealPayload = {
  name: string;
  client_id?: string;
  /** Makes a new client, who is a lead until a deal is won */
  client_name?: string;
  owner_id?: string;
  stage_id?: string;
};

export type TDealPayload = {
  name: string;
  client_id: string;
  owner_id: string;
  /** Empty: the one of the stage */
  chance: number | null;
  rough_value: string | null;
  currency: string;
  expected_close: string | null;
  source: string;
  main_contact_id: string | null;
};

export type TDealKindPayload = { kind: TBudgetKind; amount?: string; months?: number | null };

export type TDealStepPayload = { text: string; person_id?: string | null; due_on?: string | null };

/** A step that waits for whoever is signed in. */
export type TMyDealStep = Pick<TDealStep, "id" | "text" | "due_on" | "is_late" | "kind"> & {
  deal: { id: string; name: string };
  client_name: string;
};

export type TDealBoardColumn = { stage_id: string; count: number; totals: TDealTotal[]; deals: TDeal[] };

export type TDealBoard = { can_create: boolean; columns: TDealBoardColumn[] };

export type TDealCloses = "late" | "this_month" | "next_month" | "this_quarter" | "none";

export type TDealSortField = "name" | "client" | "value" | "chance" | "owner" | "next_step" | "expected_close" | "days";

/** With a "-" in front for the other way around */
export type TDealSort = TDealSortField | `-${TDealSortField}`;

/** What narrows down the deals. The names are the ones in the address and in a saved view. */
export type TDealFilters = {
  state?: TDealState | "all";
  stage?: string;
  owner?: string;
  client?: string;
  closes?: TDealCloses;
  late_steps?: true;
  search?: string;
};

/** Only the page of a contact asks for the deals they're the main contact of. */
export type TDealQuery = TDealFilters & { contact?: string };

export type TDealLayout = "board" | "list";

export type TDealViewPayload = {
  name: string;
  layout: TDealLayout;
  filters: TDealFilters;
  sort: TDealSort | "";
  is_shared: boolean;
};

export type TDealView = TDealViewPayload & { id: string; can_edit: boolean };

/** What a retainer's first month comes to when it starts halfway. */
export type TDealFirstMonth = { starts_on: string; days: number; of_days: number; full: string; by_day: string };

/** What the form about the start of the work can be filled in with. */
export type TDealStartChoices = {
  project_name: string;
  projects: { id: string; name: string; is_clients: boolean; can_set_lead: boolean }[];
  project_id: string | null;
  lead_id: string | null;
  starts_on: string;
  /** There's time on the retainer already, so its first day and month stay as they are */
  is_first_day_fixed: boolean;
  /** What was picked on the budget, if the first month is short */
  is_first_by_day: boolean;
  client_sees_new_work: boolean;
  has_services: boolean;
  contacts: { id: string; name: string; email: string; is_main: boolean }[];
  first_month: TDealFirstMonth | null;
};

export type TDealStart = {
  starts_on: string;
  /** A project that's there already, or the name of a new one */
  project_id?: string;
  project_name?: string;
  template_id?: string | null;
  /** Who fills the roles of the template: the id of the role, and the one of a person */
  roles?: Record<string, string | null>;
  lead_id?: string | null;
  is_first_by_day?: boolean;
  contact_ids?: string[];
};

/** The work is started, or a worker builds the project from a template first. */
export type TDealStartAnswer = TDealDetail | { job_id: string };

export type TDealError = {
  error?: string;
  field?: string;
  code?: "already_won" | "already_started" | "starting" | "has_deals";
  /** Someone else was first, so this is how the deal is now. */
  deal?: TDealDetail;
  count?: number;
};
