/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** Something that's still open in a project. */
export type TProjectOpenWork = {
  key: string;
  /**
   * Where its texts are: `<text_key>.title`, `<text_key>.left` for when it stays open, and `<text_key>.resolve` and
   * `<text_key>.resolved` for what closing can do about it.
   */
  text_key: string;
  count: number;
  url: string;
  can_resolve: boolean;
};

export type TProjectClosing = {
  is_closed: boolean;
  closed_at: string | null;
  /** Empty for a project that was only archived. */
  closed_by: string;
  client_keeps_access: boolean | null;
  clients: { id: string; name: string }[];
  open: TProjectOpenWork[];
  /** False once there are hours on it. */
  can_delete: boolean;
  /** What keeps it from being deleted, such as `hours`. */
  blocked_by: string[];
};

export type TProjectClosePayload = {
  client_keeps_access: boolean;
  /** Keys of what closing should take care of */
  resolve: string[];
};

/** Why something can't be deleted. */
export type TDeleteRefusal = {
  error?: string;
  blocked_by?: string[];
};
