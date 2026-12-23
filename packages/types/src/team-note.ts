/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TActivityValue } from "./record-activity";

export type TTeamNoteFile = { id: string; name: string; size: number };

export type TTeamNote = {
  id: string;
  html: string;
  files: TTeamNoteFile[];
  is_edited: boolean;
  can_edit: boolean;
  can_delete: boolean;
  /** Empty for a note about the client itself */
  deal: { id: string; name: string } | null;
};

export type TTeamNotePayload = {
  html: string;
  file_ids?: string[];
  /** Who of the people it mentions gets added to the deal */
  add_ids?: string[];
};

type TTimelineBase = {
  id: string;
  at: string;
  /** Empty when nobody did it, or when that person was removed */
  by: { id: string; name: string; avatar_url: string | null } | null;
};

export type TTimelineNote = TTimelineBase & { kind: "note"; note: TTeamNote };

export type TTimelineMove = TTimelineBase & {
  kind: "move";
  from: { key: string; name: string };
  to: { key: string; name: string };
  deal: { id: string; name: string };
};

export type TTimelineEvent = TTimelineBase & {
  kind: "event";
  record_type: string;
  record_id: string;
  verb: string;
  title: string;
  changes: { field: string; old: TActivityValue; new: TActivityValue }[];
};

export type TTimelineRow = TTimelineNote | TTimelineMove | TTimelineEvent;

export type TTimeline = { results: TTimelineRow[]; total: number };

/** Some of the people a note mentions can't open the deal. */
export type TCantSee = {
  code: "cant_see";
  error: string;
  people: { id: string; name: string; can_be_added: boolean }[];
};
