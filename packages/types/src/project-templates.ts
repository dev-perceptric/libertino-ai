/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TProjectTemplateKind = "client" | "internal";

export type TProjectTemplateRole = {
  id: string;
  name: string;
};

export type TProjectTemplate = {
  id: string;
  name: string;
  description: string;
  kind: TProjectTemplateKind;
  /** Came with the workspace. It can be archived, but stays. */
  is_starter: boolean;
  /** Work that lands on a weekend moves to Monday. */
  moves_weekends: boolean;
  archived: boolean;
  roles: TProjectTemplateRole[];
  counts: { work_items: number; modules: number; pages: number };
  /** From day 1 up to and including the last due date. */
  days: number;
  /** Empty for the starters. */
  created_by: string | null;
  updated_at: string;
  can_edit: boolean;
};

export type TProjectTemplateChanges = Partial<
  Pick<TProjectTemplate, "name" | "description" | "kind" | "roles" | "moves_weekends" | "archived">
>;

/** What a project can hand over. Later modules can add parts, so there may be more keys than these. */
export type TProjectPartKey =
  | "states"
  | "labels"
  | "modules"
  | "work_items"
  | "sub_items"
  | "relations"
  | "pages"
  | "views"
  | "settings"
  | "repeating_work"
  | "milestones";

export type TProjectPart = {
  key: TProjectPartKey;
  count: number;
};

export type TProjectPerson = {
  id: string;
  name: string;
  /** The role the server suggests. */
  role: string;
  work_items: number;
};

/** A project as it would go into a template. */
export type TProjectTemplateDescription = {
  name: string;
  /** YYYY-MM-DD */
  start_date: string;
  parts: TProjectPart[];
  people: TProjectPerson[];
  /** The templates this person may replace. */
  templates: { id: string; name: string }[];
};

/** A project as it would be copied. */
export type TProjectCopyDescription = Pick<TProjectTemplateDescription, "name" | "start_date" | "parts">;

export type TSaveTemplatePayload = {
  name: string;
  description: string;
  kind: TProjectTemplateKind;
  parts: TProjectPartKey[];
  /** The role's name for each person's id. People without a name stay behind. */
  roles: Record<string, string>;
  start_date: string;
  moves_weekends: boolean;
  /** Replaces this template instead of adding one. */
  template_id?: string;
};

export type TUseTemplatePayload = {
  name: string;
  start_date: string;
  client_id: string | null;
  /** Who takes each role, by the role's id. */
  roles: Record<string, string | null>;
};

export type TCopyProjectPayload = {
  name: string;
  start_date: string;
  client_id: string | null;
  parts: TProjectPartKey[];
  keep_people: boolean;
  moves_weekends: boolean;
};

/** A project being set up from a template or as a copy. */
export type TProjectBuild = {
  id: string;
  state: "waiting" | "working" | "done" | "failed";
  done: number;
  total: number;
  project_id: string | null;
  error: string | null;
  /** The answer that has to change before it can work, such as a name that was taken meanwhile. */
  field: string | null;
};
