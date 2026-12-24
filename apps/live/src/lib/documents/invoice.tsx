/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { StyleSheet, Text, View } from "@react-pdf/renderer";
import { z } from "zod";
import { addressLines, formatHours, formatPercent, formatQuantity } from "./invoice-format";
import { DocumentHeading, DocumentPage, INK, LineTable, Note, Totals } from "./parts";
import type { TColumn } from "./parts";
import { INVOICE_TEXTS } from "./texts/invoice";
import type { TInvoiceTexts } from "./texts/invoice";
import { currencySchema, daySchema, decimalSchema } from "./types";
import type { TBodyProps, TDocumentTemplate } from "./types";

// Each page lays out everything that comes after it again. In parts, a year of hours takes seconds instead of minutes
const HOURS_PER_PART = 150;

// Strict all the way down: a field nobody thought of, such as a private name, stops the document
const addressSchema = z.strictObject({
  line1: z.string(),
  line2: z.string(),
  postal_code: z.string(),
  city: z.string(),
  region: z.string(),
  country: z.string(),
});

const party = {
  name: z.string(),
  address: addressSchema,
  tax_number: z.string(),
  company_number: z.string(),
};

const bankSchema = z.strictObject({
  holder: z.string().optional(),
  bank_name: z.string().optional(),
  iban: z.string().optional(),
  bic: z.string().optional(),
  account_number: z.string().optional(),
  bank_code: z.string().optional(),
  note: z.string().optional(),
});

const lineSchema = z.strictObject({
  text: z.string(),
  minutes: z.number().int(),
  quantity: decimalSchema.nullable(),
  // Empty for a line without one, such as a part of a fixed price
  unit: z.enum(["", "hour", "day", "piece"]),
  price: decimalSchema.nullable(),
  discount: decimalSchema,
  tax_percent: decimalSchema.nullable(),
  amount: decimalSchema,
});

const schema = z.strictObject({
  kind: z.enum(["invoice", "credit_note"]),
  number: z.string(),
  date: daySchema.nullable(),
  due_date: daySchema.nullable(),
  language: z.string(),
  currency: currencySchema,
  seller: z.strictObject({ ...party, bank: bankSchema }),
  buyer: z.strictObject(party),
  reference: z.string(),
  po_number: z.string(),
  note: z.string(),
  period: z.strictObject({ from: daySchema, to: daySchema }).nullable(),
  corrects: z.strictObject({ number: z.string(), date: daySchema }).nullable(),
  lines: z.array(lineSchema),
  subtotal: decimalSchema,
  taxes: z.array(
    z.strictObject({
      name: z.string(),
      percent: decimalSchema,
      note: z.string(),
      subtotal: decimalSchema,
      amount: decimalSchema,
    })
  ),
  total: decimalSchema,
  // Credit of the client that came off, and what's left then. Without credit neither is there
  credit_used: decimalSchema.optional(),
  to_pay: decimalSchema.optional(),
  files: z.array(z.strictObject({ id: z.string(), name: z.string(), size: z.number() })),
  hours: z
    .array(
      z.strictObject({
        date: daySchema,
        text: z.string(),
        minutes: z.number().int(),
        person: z.string().optional(),
        note: z.string().optional(),
      })
    )
    .nullable(),
  /** Only on a draft */
  is_draft: z.boolean().optional(),
});

type TInvoiceData = z.infer<typeof schema>;
type TBody = TBodyProps<TInvoiceData>;
type TPart = Pick<TBody, "data" | "language" | "format"> & { text: TInvoiceTexts };

const styles = StyleSheet.create({
  parties: { flexDirection: "row", gap: 24, marginBottom: 18 },
  party: { flex: 1 },
  label: { fontSize: 8.5, lineHeight: 1.45, color: "#52525b", marginBottom: 2 },
  strong: { fontWeight: 700 },
  facts: { flexDirection: "row", flexWrap: "wrap", rowGap: 10, columnGap: 28, marginBottom: 6 },
  block: { marginTop: 22 },
  heading: { fontSize: 13, lineHeight: 1.3, fontWeight: 700, marginBottom: 2 },
  pair: { flexDirection: "row", gap: 12 },
  pairLabel: { width: 120, color: "#52525b" },
  pairText: { flex: 1 },
  draft: {
    position: "absolute",
    top: 210,
    left: -40,
    right: -40,
    textAlign: "center",
    fontSize: 96,
    fontWeight: 700,
    color: INK,
    opacity: 0.07,
    transform: "rotate(-28deg)",
  },
});

const fill = (text: string, values: Record<string, string>): string =>
  Object.entries(values).reduce((filled, [key, value]) => filled.replace(`{${key}}`, () => value), text);

const Party = ({
  label,
  party: { name, address, tax_number, company_number },
  language,
  text,
}: {
  label: string;
  party: TInvoiceData["buyer"];
} & Pick<TPart, "language" | "text">) => (
  <View style={styles.party}>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.strong}>{name}</Text>
    {addressLines(address, language).map((line, index) => (
      <Text key={index}>{line}</Text>
    ))}
    {tax_number ? <Text>{`${text.tax_number}: ${tax_number}`}</Text> : null}
    {company_number ? <Text>{`${text.company_number}: ${company_number}`}</Text> : null}
  </View>
);

const Facts = ({ data, format, text }: TPart) => {
  const facts = [
    { label: text.date, value: data.date && format.date(data.date) },
    { label: text.due, value: data.kind === "invoice" && data.due_date && format.date(data.due_date) },
    { label: text.reference, value: data.reference },
    { label: text.po_number, value: data.po_number },
    {
      label: text.period,
      value: data.period && [...new Set([data.period.from, data.period.to].map(format.date))].join(" – "),
    },
  ].filter(({ value }) => value);
  if (!facts.length) return null;
  return (
    <View style={styles.facts}>
      {facts.map(({ label, value }) => (
        <View key={label}>
          <Text style={styles.label}>{label}</Text>
          <Text>{value}</Text>
        </View>
      ))}
    </View>
  );
};

type TLine = TInvoiceData["lines"][number];

/** A line without one price for all of it still says how many hours are on it. */
const quantityOf = ({ quantity, unit, minutes }: TLine, language: string): string => {
  // Hours someone typed have no minutes behind them
  if (minutes && (quantity === null || unit === "hour")) return formatHours(minutes, language);
  return quantity === null ? "" : formatQuantity(quantity, unit || "piece", language);
};

const Lines = ({ data, style, language, format, text }: TPart & Pick<TBody, "style">) => {
  const hasDiscount = data.lines.some(({ discount }) => Number(discount));
  const hasTax = data.lines.some(({ tax_percent }) => tax_percent !== null);
  const columns: (TColumn & { isOff?: boolean; read: (line: TLine) => string })[] = [
    { label: text.description, read: (line) => line.text },
    { label: text.quantity, width: "14%", align: "right", read: (line) => quantityOf(line, language) },
    {
      label: text.price,
      width: "17%",
      align: "right",
      read: ({ price }) => (price === null ? "" : format.money(price, data.currency)),
    },
    {
      label: text.discount,
      width: "13.5%",
      align: "right",
      isOff: !hasDiscount,
      read: ({ discount }) => (Number(discount) ? formatPercent(discount, language) : ""),
    },
    {
      label: text.tax,
      width: "12.5%",
      align: "right",
      isOff: !hasTax,
      read: ({ tax_percent }) => (tax_percent === null ? "" : formatPercent(tax_percent, language)),
    },
    { label: text.amount, width: "19%", align: "right", read: ({ amount }) => format.money(amount, data.currency) },
  ];
  const shown = columns.filter(({ isOff }) => !isOff);
  return (
    <LineTable style={style} columns={shown} rows={data.lines.map((line) => shown.map(({ read }) => read(line)))} />
  );
};

const Payment = ({ data, text }: Pick<TPart, "data" | "text">) => {
  const { bank } = data.seller;
  const rows = [
    { label: text.holder, value: bank.holder },
    { label: text.bank, value: bank.bank_name },
    // In groups of four: "NL91ABNA0417164300" becomes "NL91 ABNA 0417 1643 00", and "NL91" stays as it is
    // https://regex101.com/?flavor=javascript&regex=%28.%7B4%7D%29%28%3F%3D.%29&flags=g&testString=NL91ABNA0417164300%0ANL91
    { label: "IBAN", value: bank.iban?.replace(/(.{4})(?=.)/g, "$1 ") },
    { label: "BIC", value: bank.bic },
    { label: text.account_number, value: bank.account_number },
    { label: text.bank_code, value: bank.bank_code },
  ].filter(({ value }) => value);
  if (data.kind !== "invoice" || !rows.length) return null;
  return (
    <View style={styles.block} wrap={false}>
      <Text style={styles.heading}>{text.pay_to}</Text>
      {rows.map(({ label, value }) => (
        <View key={label} style={styles.pair}>
          <Text style={styles.pairLabel}>{label}</Text>
          <Text style={styles.pairText}>{value}</Text>
        </View>
      ))}
      {bank.note ? <Text>{bank.note}</Text> : null}
      {data.number ? <Text>{fill(text.mention, { number: data.number })}</Text> : null}
    </View>
  );
};

type THoursProps = TPart & Pick<TBody, "style"> & { rows: NonNullable<TInvoiceData["hours"]>; isFirst: boolean };

const Hours = ({ data, rows, isFirst, style, language, format, text }: THoursProps) => {
  const hasPeople = data.hours?.some(({ person }) => person);
  return (
    <View break={isFirst}>
      {isFirst ? <Text style={styles.heading}>{text.hours}</Text> : null}
      <LineTable
        style={style}
        columns={[
          { label: text.date, width: "24%" },
          { label: text.work },
          ...(hasPeople ? [{ label: text.person, width: "24%" }] : []),
          { label: text.hours, width: "16%", align: "right" },
        ]}
        rows={rows.map((row) => [
          format.date(row.date),
          [row.text, row.note].filter(Boolean).join("\n"),
          ...(hasPeople ? [row.person ?? ""] : []),
          formatHours(row.minutes, language),
        ])}
      />
    </View>
  );
};

/** What it comes to. With credit it's three rows: the total, the credit, and what's still to pay. */
const totalRows = ({ data, format, text }: TPart): { label: string; amount: string; strong?: boolean }[] => {
  const { kind, total, credit_used, to_pay, currency } = data;
  const label = kind === "invoice" ? text.total : text.credit_total;
  if (!credit_used || to_pay === undefined) return [{ label, amount: format.money(total, currency), strong: true }];
  return [
    { label: text.total_before, amount: format.money(total, currency) },
    { label: text.credit_used, amount: format.money(`-${credit_used}`, currency) },
    { label, amount: format.money(to_pay, currency), strong: true },
  ];
};

const titleOf = ({ kind, number }: TInvoiceData, text: TInvoiceTexts): string =>
  [kind === "invoice" ? text.invoice : text.credit_note, number].filter(Boolean).join(" ");

const Body = ({ data, style, language, format }: TBody) => {
  const text = INVOICE_TEXTS[language];
  const part = { data, language, format, text };
  const hours = data.hours ?? [];
  const parts = Array.from({ length: Math.ceil(hours.length / HOURS_PER_PART) }, (_, index) =>
    hours.slice(index * HOURS_PER_PART, (index + 1) * HOURS_PER_PART)
  );
  const [firstHours, ...moreHours] = parts;
  const draftMark = data.is_draft ? (
    <Text style={styles.draft} fixed>
      {text.draft}
    </Text>
  ) : null;
  const taxNotes = data.taxes.map(({ note }) => note).filter(Boolean);
  return (
    <>
      <DocumentPage style={style} language={language}>
        <DocumentHeading style={style} title={titleOf(data, text)}>
          {data.corrects
            ? fill(text.for_invoice, { number: data.corrects.number, date: format.date(data.corrects.date) })
            : null}
        </DocumentHeading>
        <View style={styles.parties}>
          <Party label={text.from} party={data.seller} language={language} text={text} />
          <Party label={text.to} party={data.buyer} language={language} text={text} />
        </View>
        <Facts {...part} />
        <Lines {...part} style={style} />
        <Totals
          style={style}
          rows={[
            { label: text.subtotal, amount: format.money(data.subtotal, data.currency) },
            ...data.taxes.map(({ name, percent, subtotal, amount }) => ({
              label: fill(text.tax_on, {
                // Many people put it in the name already
                name: name.includes(percent) ? name : `${name} ${formatPercent(percent, language)}`,
                amount: format.money(subtotal, data.currency),
              }),
              amount: format.money(amount, data.currency),
            })),
            ...totalRows(part),
          ]}
        />
        {taxNotes.length ? <Note>{taxNotes.join("\n")}</Note> : null}
        {data.note ? <Note>{data.note}</Note> : null}
        <Payment data={data} text={text} />
        {data.files.length ? (
          <View style={styles.block}>
            <Text style={styles.heading}>{text.files}</Text>
            {data.files.map(({ id, name }) => (
              <Text key={id}>{name}</Text>
            ))}
          </View>
        ) : null}
        {firstHours ? <Hours {...part} style={style} rows={firstHours} isFirst /> : null}
        {draftMark}
      </DocumentPage>
      {moreHours.map((rows, index) => (
        <DocumentPage key={index} style={style} language={language} hasHeader={false}>
          <Hours {...part} style={style} rows={rows} isFirst={false} />
          {draftMark}
        </DocumentPage>
      ))}
    </>
  );
};

/** An invoice or a credit note. The parts and their order are the same as on the page in the app. */
export const invoice: TDocumentTemplate<TInvoiceData> = {
  schema,
  title: (data, language) => titleOf(data, INVOICE_TEXTS[language]),
  Body,
};
