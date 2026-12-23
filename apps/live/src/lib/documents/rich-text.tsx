/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Link, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { Html } from "react-pdf-html";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";

const LINE = "#d4d4d8";

/**
 * Only what a document can show. Pictures, frames and styles go, because drawing them would open their address
 * from our server. Entities become the characters they stand for.
 */
export const cleanHtml = (html: string): string =>
  sanitizeHtml(html, {
    allowedTags: [
      ...["p", "div", "br", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code", "span"],
      ...["strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td"],
    ],
    allowedAttributes: { a: ["href"], ol: ["start"], th: ["colspan"], td: ["colspan"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
    transformTags: {
      del: "s",
      strike: "s",
      a: (tagName, { href = "" }) => ({
        tagName,
        attribs: /^(https?|mailto):/i.test(href) ? { href } : ({} as sanitizeHtml.Attributes),
      }),
    },
  });

/** For a template's schema: text people wrote in the editor. */
export const htmlSchema = z.string().transform(cleanHtml);

type TElementProps = {
  children?: ReactNode;
  element: { attributes: Record<string, string>; indexOfType: number };
  style: object[];
};

const Cell = ({ children, element, style }: TElementProps) => {
  const columns = Math.min(Math.max(Number.parseInt(element.attributes.colspan ?? "1", 10) || 1, 1), 50);
  return <View style={[...style, { flexGrow: columns, flexBasis: 0 }]}>{children}</View>;
};

const renderers = {
  a: ({ children, element, style }: TElementProps) =>
    element.attributes.href ? (
      <Link src={element.attributes.href} style={style}>
        {children}
      </Link>
    ) : (
      <Text>{children}</Text>
    ),
  // The library's own cells fail outside a table, and its rows are cut off when they're taller than a page
  td: Cell,
  th: Cell,
  tr: ({ children, style }: TElementProps) => <View style={style}>{children}</View>,
};

const FONT_SIZE = 10;
const heading = (fontSize: number) => ({ fontSize, fontWeight: 700, marginTop: 10, marginBottom: 4 });

const stylesheet = {
  h1: heading(16),
  h2: heading(14),
  h3: heading(12),
  h4: heading(11),
  h5: heading(FONT_SIZE),
  h6: heading(FONT_SIZE),
  p: { marginTop: 0, marginBottom: 6 },
  ul: { marginTop: 0, marginBottom: 6 },
  ol: { marginTop: 0, marginBottom: 6 },
  li_bullet: { width: 18, paddingRight: 6 },
  "li p": { marginBottom: 2 },
  "li ul": { marginBottom: 0 },
  "li ol": { marginBottom: 0 },
  blockquote: { marginVertical: 6, marginHorizontal: 0, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: LINE },
  pre: { marginVertical: 6 },
  a: { color: "inherit", textDecoration: "underline" },
  table: { marginVertical: 6, borderTopWidth: 0.75, borderColor: LINE },
  tr: { borderBottomWidth: 0.75, borderColor: LINE },
  td: { paddingVertical: 4, paddingHorizontal: 6 },
  th: { paddingVertical: 4, paddingHorizontal: 6, fontWeight: 700 },
  "td p": { marginBottom: 0 },
  "th p": { marginBottom: 0 },
};

/** Text from the editor, in the document's own font and color. */
export const RichText = ({ html }: { html: string }) => (
  <Html style={{ fontSize: FONT_SIZE }} stylesheet={stylesheet} renderers={renderers as never}>
    {cleanHtml(html)}
  </Html>
);
