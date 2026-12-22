/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TTimer = {
  issue_id: string;
  project_id: string;
  key: string;
  name: string;
  /** Without a client there is nobody to bill. */
  client_name: string | null;
  /** How much it counted when the server answered. */
  seconds: number;
  is_running: boolean;
  started_at: string;
};

export type TTimeEntryPayload = {
  minutes: number;
  /** YYYY-MM-DD */
  date: string;
  note: string;
  is_billable: boolean;
};

export type TTimeEntry = TTimeEntryPayload & {
  id: string;
  /** Empty when the work item was deleted. Its time stays. */
  issue_id: string | null;
  project_id: string;
  /** Key and name */
  work_item: string;
  client_id: string | null;
  user_id: string;
  user_name: string;
  user_avatar: string | null;
  can_edit: boolean;
  /** Only for admins. */
  worth?: number;
};

export type TWorkItemTime = {
  client_name: string | null;
  minutes: number;
  entries: TTimeEntry[];
};

export type TTimeReportRow = {
  client_id: string | null;
  project_id: string;
  user_id: string;
  minutes: number;
  billable_minutes: number;
  /** Only for admins. */
  worth?: number;
};

export type TTimeReport = {
  rows: TTimeReportRow[];
  /** `monthly_hours` is empty for someone who can't see all of the client's work. */
  clients: { id: string; name: string; monthly_hours: number | null }[];
  people: { id: string; name: string; avatar_url: string | null }[];
  projects: { id: string; name: string }[];
};

export type TTimeReportParams = {
  /** YYYY-MM-DD, both days included */
  start: string;
  end: string;
};
