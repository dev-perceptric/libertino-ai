/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TDocumentFont = "inter" | "source_serif";

export type TDocumentPageSize = "A4" | "LETTER";

/** What an admin can change about the look of documents. */
export type TDocumentLook = {
  /** Empty: the colour of the client portal. */
  accent_color: string;
  font: TDocumentFont;
  page_size: TDocumentPageSize;
  footer: string;
};

export type TDocumentStyle = TDocumentLook & {
  /** Shown when there's no logo. */
  name: string;
  /** The workspace's logo, which is changed in the general settings. */
  logo_url: string | null;
  portal_accent_color: string;
};
