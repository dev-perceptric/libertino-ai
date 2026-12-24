/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { z } from "zod";
import { formatMonths, formatPercent, formatQuantity } from "./invoice-format";
import { DocumentHeading, DocumentPage, LineTable, Note, Totals } from "./parts";
import { htmlSchema, RichText } from "./rich-text";
import { INVOICE_TEXTS } from "./texts/invoice";
import type { TInvoiceTexts } from "./texts/invoice";
import { PROPOSAL_TEXTS } from "./texts/proposal";
import type { TProposalTexts } from "./texts/proposal";
import { currencySchema, daySchema, decimalSchema } from "./types";
import type { TBodyProps, TDocumentTemplate } from "./types";

// Strict all the way down: a field nobody thought of, such as a cost, stops the document
const unitSchema = z.enum(["hour", "day", "piece"]);

const lineSchema = z.strictObject({
  name: z.string(),
  basis: z.enum(["fixed", "hours", "up_to", "estimate", "included"]),
  detail: z
    .strictObject({
      // Empty for hours as they come
      quantity: decimalSchema.nullable(),
      unit: unitSchema,
      price: decimalSchema,
      discount: decimalSchema,
    })
    .nullable(),
  total: decimalSchema.nullable(),
});

const priceSchema = z.strictObject({
  shows: z.enum(["lines", "sections", "total"]),
  currency: currencySchema,
  per: z.literal("month").nullable(),
  months: z.number().int().nullable(),
  sections: z
    .array(z.strictObject({ name: z.string(), total: decimalSchema.nullable(), lines: z.array(lineSchema).optional() }))
    .optional(),
  open_hours: z.array(
    z.strictObject({ name: z.string().optional(), unit: unitSchema, price: decimalSchema, is_extra: z.boolean() })
  ),
  subtotal: decimalSchema.nullable(),
  tax: z.strictObject({ name: z.string(), percent: decimalSchema, note: z.string(), amount: decimalSchema }).nullable(),
  total: decimalSchema.nullable(),
  in_all: z.strictObject({ subtotal: decimalSchema, tax: decimalSchema.nullable(), total: decimalSchema }).nullable(),
  /** What's paid when. Without tax, like the lines */
  plan: z
    .array(
      z.strictObject({
        line: z.string().optional(),
        text: z.string(),
        amount: decimalSchema,
        on: daySchema.nullable(),
        milestone: z.string().nullable(),
      })
    )
    .optional(),
});

const wording = { title: z.string(), html: htmlSchema };

const partSchema = z.discriminatedUnion("id", [
  z.strictObject({ id: z.literal("intro"), ...wording }),
  z.strictObject({
    id: z.literal("included"),
    ...wording,
    sections: z.array(
      z.strictObject({
        name: z.string(),
        text: z.string(),
        lines: z.array(z.strictObject({ name: z.string(), text: z.string() })),
      })
    ),
  }),
  z.strictObject({ id: z.literal("price"), ...wording, price: priceSchema }),
  z.strictObject({
    id: z.literal("dates"),
    ...wording,
    starts_on: daySchema.nullable(),
    ends_on: daySchema.nullable(),
    months: z.number().int().nullable(),
  }),
  z.strictObject({ id: z.literal("terms"), ...wording }),
]);

const schema = z.strictObject({
  number: z.string(),
  version: z.number().int(),
  title: z.string(),
  language: z.string(),
  valid_until: daySchema.nullable(),
  client_name: z.string(),
  sent_by: z.string(),
  parts: z.array(partSchema),
  has_terms: z.boolean(),
  /** Only on the signed copy: one more page */
  acceptance: z
    .strictObject({
      name: z.string(),
      email: z.string(),
      /** With the offset of the agency's timezone */
      at: z.iso.datetime({ offset: true }),
      ip_address: z.string(),
      browser: z.string(),
      fingerprint: z.string(),
      /** Who on the team wrote down a yes from a call. Empty: the client did it here */
      recorded_by: z.string(),
    })
    .optional(),
});

type TProposalData = z.infer<typeof schema>;
type TPart = TProposalData["parts"][number];
type TPrice = z.infer<typeof priceSchema>;
type TLine = z.infer<typeof lineSchema>;
type TBody = TBodyProps<TProposalData>;
type TWords = { language: TBody["language"]; format: TBody["format"]; text: TProposalTexts & Labels };
type Labels = Pick<TInvoiceTexts, "description" | "amount" | "subtotal">;
type TPlanPart = NonNullable<TPrice["plan"]>[number];
type TPriceProps = TWords & Pick<TBody, "style"> & { price: TPrice };

const MUTED = "#52525b";

const styles = StyleSheet.create({
  part: { marginTop: 20 },
  heading: { fontSize: 15, lineHeight: 1.3, fontWeight: 700, marginBottom: 6 },
  section: { fontSize: 11, lineHeight: 1.35, fontWeight: 700, marginTop: 10 },
  line: { marginTop: 5 },
  strong: { fontWeight: 700 },
  muted: { color: MUTED },
  fact: { marginTop: 10 },
  label: { fontSize: 8.5, lineHeight: 1.45, color: MUTED },
  plan: { marginTop: 14 },
  hint: { marginTop: 4, color: MUTED },
});

const fill = (words: string, values: Record<string, string>): string =>
  Object.entries(values).reduce((filled, [key, value]) => filled.replace(`{${key}}`, () => value), words);

/** Room for the first lines below a heading, so it never ends a page. */
const Heading = ({ children }: { children: string }) => (
  <Text style={styles.heading} minPresenceAhead={60}>
    {children}
  </Text>
);

const perUnit = (price: string, unit: "hour" | "day" | "piece", { currency }: TPrice, { format, text }: TWords) => {
  const amount = format.money(price, currency);
  if (unit === "piece") return amount;
  return fill(unit === "day" ? text.per_day : text.per_hour, { price: amount });
};

/** What a line's amount is made of, and how firm it is. */
const belowName = ({ basis, detail }: TLine, price: TPrice, words: TWords): string => {
  const { language, format, text } = words;
  const isOpen = detail !== null && detail.quantity === null;
  const parts: string[] = [];
  if (detail && detail.quantity !== null)
    parts.push(
      `${formatQuantity(detail.quantity, detail.unit, language)} × ${format.money(detail.price, price.currency)}`
    );
  if (detail && Number(detail.discount))
    parts.push(fill(text.less, { percent: formatPercent(detail.discount, language) }));
  const firmness = {
    hours: isOpen ? "" : text.basis_hours,
    up_to: text.up_to,
    estimate: text.estimate,
    fixed: "",
    included: "",
  };
  return [parts.join(", "), firmness[basis]].filter(Boolean).join("\n");
};

const amountOf = (line: TLine, price: TPrice, words: TWords): string => {
  if (line.basis === "included") return words.text.is_included;
  if (line.total !== null) return words.format.money(line.total, price.currency);
  return line.detail ? perUnit(line.detail.price, line.detail.unit, price, words) : "";
};

const Lines = ({ price, style, ...words }: TPriceProps) => {
  const { sections = [], shows, currency } = price;
  const { text, format } = words;
  const columns = [{ label: text.description }, { label: text.amount, width: "30%", align: "right" as const }];
  if (shows === "sections")
    return (
      <LineTable
        style={style}
        columns={columns}
        rows={sections.map(({ name, total }) => [
          name || text.other,
          total === null ? "" : format.money(total, currency),
        ])}
      />
    );
  return sections.map(({ name, lines = [] }, index) => (
    <View key={index}>
      {name ? (
        <Text style={styles.section} minPresenceAhead={60}>
          {name}
        </Text>
      ) : null}
      <LineTable
        style={style}
        columns={columns}
        rows={lines.map((line) => [
          [line.name, belowName(line, price, words)].filter(Boolean).join("\n"),
          amountOf(line, price, words),
        ])}
      />
    </View>
  ));
};

type TSums = { subtotal: string; tax: string | null; total: string };

/** The amounts come written out. Nothing is added up here. */
const Sums = ({
  price,
  sums,
  period,
  style,
  language,
  format,
  text,
}: TPriceProps & { sums: TSums; period?: string }) => {
  const label = (words: string) => (period ? `${words}, ${period}` : words);
  const taxName = price.tax?.name ?? "";
  const percent = price.tax?.percent ?? "0";
  return (
    <Totals
      style={style}
      rows={[
        ...(sums.tax === null
          ? []
          : [
              { label: label(text.subtotal), amount: format.money(sums.subtotal, price.currency) },
              {
                // Many people put the percentage in the name already
                label: label(taxName.includes(percent) ? taxName : `${taxName} ${formatPercent(percent, language)}`),
                amount: format.money(sums.tax, price.currency),
              },
            ]),
        { label: label(text.total), amount: format.money(sums.total, price.currency), strong: true },
      ]}
    />
  );
};

const momentOf = ({ on, milestone }: TPlanPart, { format, text }: TWords): string => {
  if (on) return fill(text.plan_on, { date: format.date(on) });
  return milestone ? fill(text.plan_after, { milestone }) : "";
};

/** The parts of each line with a payment plan. */
const Plan = ({ plan, price, style, ...words }: TPriceProps & { plan: TPlanPart[] }) => {
  const { text, format } = words;
  // The parts of one line follow each other
  const groups: TPlanPart[][] = [];
  for (const part of plan) {
    const last = groups.at(-1);
    if (last && last[0].line === part.line) last.push(part);
    else groups.push([part]);
  }
  return (
    <View style={styles.plan}>
      <Text style={styles.section} minPresenceAhead={80}>
        {text.plan}
      </Text>
      {groups.map((parts, index) => (
        <View key={index}>
          {parts[0].line ? (
            <Text style={styles.line} minPresenceAhead={60}>
              {parts[0].line}
            </Text>
          ) : null}
          <LineTable
            style={style}
            columns={[{ label: text.description }, { label: text.amount, width: "30%", align: "right" }]}
            rows={parts.map((part) => [
              [part.text, momentOf(part, words)].filter(Boolean).join("\n"),
              format.money(part.amount, price.currency),
            ])}
          />
        </View>
      ))}
      {/* The total above is with tax. Without any, the prices say so already */}
      {price.tax && Number(price.tax.amount) ? <Note>{text.plan_without_tax}</Note> : null}
    </View>
  );
};

const Price = ({ price, style, ...words }: TPriceProps) => {
  const { text, language } = words;
  const { subtotal, tax, total, in_all: inAll, months } = price;
  const notes = [
    ...price.open_hours.map(({ name, unit, price: amount, is_extra }) =>
      [
        fill(is_extra ? text.extra_hours : text.open_hours, { price: perUnit(amount, unit, price, words) }),
        name ? `(${name})` : "",
      ]
        .filter(Boolean)
        .join(" ")
    ),
    tax ? tax.note : text.without_tax,
  ].filter(Boolean);
  return (
    <>
      <Lines price={price} style={style} {...words} />
      {subtotal !== null && total !== null ? (
        <Sums
          price={price}
          style={style}
          sums={{ subtotal, tax: tax && tax.amount, total }}
          period={price.per ? text.per_month : undefined}
          {...words}
        />
      ) : null}
      {inAll && months ? (
        <Sums price={price} style={style} sums={inAll} period={formatMonths(months, language)} {...words} />
      ) : null}
      <Note>{notes.join("\n")}</Note>
      {price.plan?.length ? <Plan plan={price.plan} price={price} style={style} {...words} /> : null}
    </>
  );
};

const Included = ({ sections }: Pick<Extract<TPart, { id: "included" }>, "sections">) =>
  sections.map(({ name, text: about, lines }, index) => (
    <View key={index}>
      {name ? (
        <Text style={styles.section} minPresenceAhead={40}>
          {name}
        </Text>
      ) : null}
      {about ? <Text>{about}</Text> : null}
      {lines.map((line, lineIndex) => (
        <View key={lineIndex} style={styles.line}>
          <Text style={name ? undefined : styles.strong}>{line.name}</Text>
          {line.text ? <Text style={styles.muted}>{line.text}</Text> : null}
        </View>
      ))}
    </View>
  ));

const Dates = ({ part, format, language, text }: TWords & { part: Extract<TPart, { id: "dates" }> }) => (
  <>
    {part.starts_on ? <Text>{fill(text.starts_on, { date: format.date(part.starts_on) })}</Text> : null}
    {part.ends_on ? <Text>{fill(text.ends_on, { date: format.date(part.ends_on) })}</Text> : null}
    {part.months ? <Text>{fill(text.runs, { months: formatMonths(part.months, language) })}</Text> : null}
  </>
);

const Part = ({ part, style, ...words }: TWords & Pick<TBody, "style"> & { part: TPart }) => (
  <View style={styles.part}>
    <Heading>{part.title || words.text[part.id]}</Heading>
    {part.html ? <RichText html={part.html} /> : null}
    {part.id === "included" ? <Included sections={part.sections} /> : null}
    {part.id === "price" ? <Price price={part.price} style={style} {...words} /> : null}
    {part.id === "dates" ? <Dates part={part} {...words} /> : null}
  </View>
);

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <View style={styles.fact}>
    <Text style={styles.label}>{label}</Text>
    <Text>{children}</Text>
  </View>
);

const Acceptance = ({
  acceptance,
  format,
  text,
}: TWords & { acceptance: NonNullable<TProposalData["acceptance"]> }) => (
  <>
    <Heading>{text.accepted}</Heading>
    <Fact label={text.name}>{acceptance.name}</Fact>
    {acceptance.email ? <Fact label={text.email}>{acceptance.email}</Fact> : null}
    <Fact label={text.time}>{format.moment(acceptance.at)}</Fact>
    {acceptance.recorded_by ? (
      <Text style={styles.fact}>{fill(text.recorded_by, { name: acceptance.recorded_by })}</Text>
    ) : null}
    {acceptance.ip_address ? <Fact label={text.ip_address}>{acceptance.ip_address}</Fact> : null}
    {acceptance.browser ? <Fact label={text.browser}>{acceptance.browser}</Fact> : null}
    <Fact label={text.fingerprint}>{acceptance.fingerprint}</Fact>
    <Text style={styles.hint}>{text.fingerprint_hint}</Text>
  </>
);

const Body = ({ data, style, language, format }: TBody) => {
  const { description, amount, subtotal } = INVOICE_TEXTS[language];
  const words: TWords = { language, format, text: { ...PROPOSAL_TEXTS[language], description, amount, subtotal } };
  const version = data.number ? fill(words.text.version, { number: data.number, version: String(data.version) }) : "";
  const pageStyle = { ...style, footer: [version, style.footer].filter(Boolean).join("\n") };
  const about = [
    fill(words.text.for_client, { name: data.client_name }),
    data.sent_by ? fill(words.text.by, { name: data.sent_by }) : "",
    data.valid_until ? fill(words.text.valid_until, { date: format.date(data.valid_until) }) : "",
  ];
  return (
    <>
      <DocumentPage style={pageStyle} language={language}>
        <DocumentHeading style={style} title={data.title}>
          {about.filter(Boolean).join("\n")}
        </DocumentHeading>
        {data.parts.map((part) => (
          <Part key={part.id} part={part} style={style} {...words} />
        ))}
      </DocumentPage>
      {data.acceptance ? (
        <DocumentPage style={pageStyle} language={language}>
          <Acceptance acceptance={data.acceptance} {...words} />
        </DocumentPage>
      ) : null}
    </>
  );
};

/** A proposal. The parts and their order are the same as on the page the client reads. */
export const proposal: TDocumentTemplate<TProposalData> = {
  schema,
  title: (data, language) => [PROPOSAL_TEXTS[language].proposal, data.number, data.title].filter(Boolean).join(" "),
  Body,
};
