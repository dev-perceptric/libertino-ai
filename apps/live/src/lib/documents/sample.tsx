/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { z } from "zod";
import { DocumentHeading, DocumentPage, LineTable, Note, Totals } from "./parts";
import { RichText } from "./rich-text";
import { SAMPLE_TEXTS } from "./texts/sample";
import { currencySchema, daySchema, decimalSchema } from "./types";
import type { TBodyProps, TDocumentTemplate } from "./types";

const lineSchema = z.object({ description: z.string(), quantity: decimalSchema, amount: decimalSchema });

const schema = z
  .object({
    date: daySchema,
    currency: currencySchema,
    /** Left out in the preview, which has lines of its own */
    lines: z.array(lineSchema).optional(),
    total: decimalSchema.optional(),
  })
  .refine(({ lines, total }) => (lines === undefined) === (total === undefined));

type TSampleData = z.infer<typeof schema>;

// Whole amounts, for currencies without cents
const AMOUNTS = [
  { quantity: "1", amount: "1200.00" },
  { quantity: "1", amount: "3400.00" },
  { quantity: "2.5", amount: "250.00" },
];
const TOTAL = "4850.00";

const Body = ({ data, style, language, format }: TBodyProps<TSampleData>) => {
  const text = SAMPLE_TEXTS[language];
  const lines =
    data.lines ?? AMOUNTS.map(({ quantity, amount }, index) => ({ description: text.lines[index], quantity, amount }));
  return (
    <DocumentPage style={style} language={language}>
      <DocumentHeading style={style} title={text.title}>
        {format.date(data.date)}
      </DocumentHeading>
      <RichText
        html={`<p>${text.intro}</p><ul><li>${text.points[0]}</li><li>${text.points[1]} <a href="https://example.com">${text.link}</a></li></ul>`}
      />
      <LineTable
        style={style}
        columns={[
          { label: text.description },
          { label: text.quantity, width: "20%", align: "right" },
          { label: text.amount, width: "25%", align: "right" },
        ]}
        rows={lines.map((line) => [
          line.description,
          format.number(line.quantity),
          format.money(line.amount, data.currency),
        ])}
      />
      <Totals
        style={style}
        rows={[{ label: text.total, amount: format.money(data.total ?? TOTAL, data.currency), strong: true }]}
      />
      <Note>{text.note}</Note>
    </DocumentPage>
  );
};

/** A page about nothing, to see how documents look. */
export const sample: TDocumentTemplate<TSampleData> = {
  schema,
  title: (_data, language) => SAMPLE_TEXTS[language].title,
  Body,
};
