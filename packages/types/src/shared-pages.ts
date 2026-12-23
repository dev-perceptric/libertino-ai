/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TLogoProps } from "./common";
import type { TProjectClient } from "./milestones";

/** A page one client can read in their portal. */
export type TPageShare = {
  id: string;
  company_id: string;
  company_name: string;
  can_comment: boolean;
  shared_by: string;
  shared_at: string;
  /** Without the team's own answers. */
  client_comment_count: number;
};

export type TPageShares = {
  /** Only admins of the project share pages. */
  can_share: boolean;
  is_private: boolean;
  /** Who's in the project now. A share can be of a client who left it. */
  clients: TProjectClient[];
  shares: TPageShare[];
};

/** The names of clients by page id. `others` can't read it now, but their share is still there. */
export type TProjectPageShares = { pages: Record<string, { readers: string[]; others: string[] }> };

export type TPageShareComment = {
  id: string;
  author: string;
  is_client: boolean;
  text: string;
  created_at: string;
};

export type TPageShareComments = { results: TPageShareComment[]; total: number };

export type TPortalDocument = {
  id: string;
  name: string;
  logo: Partial<TLogoProps>;
  project_name: string;
  company_name: string;
  shared_by: string;
  updated_at: string;
  can_comment: boolean;
  /** The project is closed, so there's only reading left. */
  is_closed: boolean;
  comment_count: number;
};

export type TPortalDocuments = { results: TPortalDocument[]; total: number };

export type TPortalDocumentDetail = TPortalDocument & { html: string };
