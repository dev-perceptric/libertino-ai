/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactElement } from "react";
import { z } from "zod";
import type { TDocumentLanguage, TFormat } from "./format";

export const documentStyleSchema = z.object({
  name: z.string(),
  // The picture itself, never an address: nothing is fetched while drawing
  logo: z.string().regex(/^(data:image\/png;base64,[A-Za-z0-9+/]+={0,2})?$/),
  accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  font: z.enum(["inter", "source_serif"]),
  page_size: z.enum(["A4", "LETTER"]),
  footer: z.string(),
});

export type TDocumentStyle = z.infer<typeof documentStyleSchema>;

export type TBodyProps<T> = { data: T; style: TDocumentStyle; language: TDocumentLanguage; format: TFormat };

export type TDocumentTemplate<T> = {
  schema: z.ZodType<T>;
  /** The name of the document in a PDF reader */
  title(data: T, language: TDocumentLanguage): string;
  Body(props: TBodyProps<T>): ReactElement;
};

/** Amounts arrive as text, a number would lose cents. */
export const decimalSchema = z.string().regex(/^-?\d{1,20}(\.\d{1,10})?$/);
export const currencySchema = z.string().regex(/^[A-Z]{3}$/);
export const daySchema = z.iso.date();
