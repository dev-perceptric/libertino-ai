/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Document, pdf } from "@react-pdf/renderer";
import { z } from "zod";
import { TEMPLATES } from ".";
import { prepare } from "./characters";
import { DocumentError } from "./errors";
import { forgetShapes, loadFonts } from "./fonts";
import { documentLanguage, formatFor, LANGUAGES } from "./format";
import { documentStyleSchema } from "./types";

const requestSchema = z.object({
  template: z.string(),
  language: z.string(),
  style: documentStyleSchema,
  data: z.unknown(),
});

const parse = <T,>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) throw new DocumentError("invalid_document");
  return result.data;
};

/** With a logo the name isn't on the page, so letters we can't show in it don't matter. */
const hiddenName = (name: string, letters: ReadonlySet<number>): string => {
  try {
    return prepare(name, letters);
  } catch {
    return "";
  }
};

// The day of drawing would make two drawings of the same document differ
const NO_DATE = new Date(0);

/** Draws a document. The same input gives the same bytes. */
export const renderDocument = async (request: unknown): Promise<Buffer> => {
  const { template: name, language: code, style, data } = parse(requestSchema, request);
  if (!Object.hasOwn(TEMPLATES, name)) throw new DocumentError("unknown_template");
  const template = TEMPLATES[name];
  const language = documentLanguage(code);

  const letters = await loadFonts();
  const { logo, ...look } = style;
  const ready = prepare(
    {
      data: parse(template.schema, data),
      look: { ...look, name: logo ? hiddenName(look.name, letters) : look.name },
    },
    letters
  );

  forgetShapes();
  const file = await pdf(
    <Document
      title={template.title(ready.data, language)}
      author={ready.look.name}
      language={LANGUAGES[language]}
      creationDate={NO_DATE}
      modificationDate={NO_DATE}
    >
      <template.Body data={ready.data} style={{ ...ready.look, logo }} language={language} format={formatFor(code)} />
    </Document>
  ).toBlob();
  return Buffer.from(await file.arrayBuffer());
};
