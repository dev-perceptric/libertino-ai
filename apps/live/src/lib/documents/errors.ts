/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TDocumentErrorCode =
  | "invalid_document"
  | "invalid_logo"
  | "unknown_template"
  | "unsupported_characters"
  | "too_long"
  | "busy"
  | "failed";

/** Why there's no PDF. The API turns the code into a text people can read. */
export class DocumentError extends Error {
  constructor(
    readonly code: TDocumentErrorCode,
    /** The letters no font has */
    readonly characters?: string
  ) {
    super(code);
    this.name = "DocumentError";
  }
}
