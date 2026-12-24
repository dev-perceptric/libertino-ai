/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { z } from "zod";
import type { TFormat } from "./format";
import { formatHours } from "./invoice-format";
import { DocumentHeading, DocumentPage, INK, LineTable } from "./parts";
import type { TColumn } from "./parts";
import { CLIENT_REPORT_TEXTS } from "./texts/client-report";
import type { TClientReportTexts } from "./texts/client-report";
import { REPORT_TEXTS } from "./texts/report";
import { currencySchema, daySchema, decimalSchema } from "./types";
import type { TBodyProps, TDocumentTemplate } from "./types";

// Strict all the way down: a field nobody thought of, such as a cost, stops the document
const things = <K extends string, T extends z.ZodType>(key: K, item: T) =>
  z.strictObject({ key: z.literal(key), items: z.array(item), more: z.number().int().optional() });

const named = { id: z.string(), name: z.string() };
const amountSchema = decimalSchema.nullable().optional();

const lineSchema = z.strictObject({
  name: z.string(),
  billing: z.string(),
  used_minutes: z.number().int().optional(),
  used_so_far_minutes: z.number().int().optional(),
  available_minutes: z.number().int().nullable().optional(),
  left_minutes: z.number().int().nullable().optional(),
  extra_minutes: z.number().int().optional(),
  // Only for people who handle invoices
  money: z
    .strictObject({ agreed: amountSchema, used: amountSchema, left: amountSchema, invoiced: amountSchema })
    .optional(),
});

const budgetSchema = z.strictObject({
  ...named,
  kind: z.string(),
  first: daySchema.nullable(),
  last: daySchema.nullable(),
  currency: currencySchema.optional(),
  lines: z.array(lineSchema),
});

const invoiceSchema = z.strictObject({
  id: z.string(),
  kind: z.enum(["invoice", "credit_note"]),
  number: z.string(),
  date: daySchema,
  due_date: daySchema.optional(),
  currency: currencySchema,
  total: decimalSchema,
  still_to_pay: decimalSchema.optional(),
  state: z.string().optional(),
  corrects_number: z.string().optional(),
});

const schema = z.strictObject({
  agency: z.string(),
  client: z.string(),
  first_day: daySchema,
  last_day: daySchema,
  text: z.string(),
  parts: z.array(
    z.discriminatedUnion("key", [
      things("done", z.strictObject({ ...named, project: z.string(), date: daySchema })),
      things(
        "coming",
        z.strictObject({
          ...named,
          project: z.string(),
          date: daySchema.nullable(),
          status: z.enum(["received", "in_progress"]),
        })
      ),
      things("milestones", z.strictObject({ ...named, date: daySchema, is_done: z.boolean() })),
      things("reviews", z.strictObject({ ...named, date: daySchema })),
      z.strictObject({ key: z.literal("hours"), budgets: z.array(budgetSchema) }),
      things("invoices", invoiceSchema),
    ])
  ),
  /** The day it was made. Some parts are about that day, whatever the period */
  as_of: daySchema.optional(),
  /** Only on a draft */
  is_draft: z.boolean().optional(),
});

type TReport = z.infer<typeof schema>;
type TPart = TReport["parts"][number];
type TBudget = z.infer<typeof budgetSchema>;
type TShared = Pick<TBodyProps<TReport>, "style" | "language" | "format"> & { text: TClientReportTexts };

const styles = StyleSheet.create({
  intro: { marginBottom: 8 },
  part: { marginTop: 18 },
  heading: { fontSize: 13, lineHeight: 1.3, fontWeight: 700 },
  budget: { marginTop: 8 },
  strong: { fontWeight: 700 },
  muted: { color: "#52525b" },
  more: { marginTop: 6, color: "#52525b" },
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

const days = (first: string, last: string, format: TFormat): string =>
  [...new Set([first, last].map(format.date))].join(" – ");

const cell = (...lines: (string | undefined)[]): string => lines.filter(Boolean).join("\n");

/** Finished work and milestones have their own dates. */
const ABOUT_NOW: ReadonlySet<TPart["key"]> = new Set(["coming", "reviews", "hours", "invoices"]);

type TPartProps = { title: string; about?: string; more?: string; children: ReactNode };

/** A heading that never stands alone at the bottom of a page. */
const Part = ({ title, about, more, children }: TPartProps) => (
  <View style={styles.part}>
    <Text style={styles.heading} minPresenceAhead={60}>
      {title}
    </Text>
    {about ? (
      <Text style={styles.muted} minPresenceAhead={50}>
        {about}
      </Text>
    ) : null}
    {children}
    {more ? <Text style={styles.more}>{more}</Text> : null}
  </View>
);

const Hours = ({ budget, style, language, format, text }: TShared & { budget: TBudget }) => {
  const hasExtra = budget.lines.some(({ extra_minutes }) => extra_minutes);
  const hours = (minutes?: number | null) => (typeof minutes === "number" ? formatHours(minutes, language) : "");
  const money = (amount?: string | null) =>
    amount && budget.currency ? format.money(amount, budget.currency) : undefined;
  const number = (label: string): TColumn => ({ label, width: hasExtra ? "15.5%" : "18%", align: "right" });
  return (
    <View style={styles.budget}>
      <Text style={styles.strong} minPresenceAhead={50}>
        {budget.name}
      </Text>
      {budget.first && budget.last ? <Text style={styles.muted}>{days(budget.first, budget.last, format)}</Text> : null}
      <LineTable
        style={style}
        columns={[
          { label: text.work },
          number(text.this_period),
          number(text.so_far),
          number(text.agreed),
          number(text.left),
          ...(hasExtra ? [number(text.extra)] : []),
        ]}
        rows={budget.lines.map((line) => {
          const invoiced = money(line.money?.invoiced);
          return [
            cell(line.name, invoiced && `${text.invoiced} ${invoiced}`),
            hours(line.used_minutes),
            cell(hours(line.used_so_far_minutes), money(line.money?.used)),
            cell(hours(line.available_minutes), money(line.money?.agreed)),
            cell(hours(line.left_minutes), money(line.money?.left)),
            ...(hasExtra ? [line.extra_minutes ? hours(line.extra_minutes) : ""] : []),
          ];
        })}
      />
    </View>
  );
};

const date = (label: string): TColumn => ({ label, width: "24%" });

/** The columns and rows of a part that's a list. */
const tableOf = (part: Exclude<TPart, { key: "hours" }>, { format, text }: TShared): [TColumn[], string[][]] => {
  switch (part.key) {
    case "done":
      return [
        [{ label: text.work }, { label: text.project, width: "26%" }, date(text.date)],
        part.items.map((item) => [item.name, item.project, format.date(item.date)]),
      ];
    case "coming":
      return [
        [
          { label: text.work },
          { label: text.project, width: "22%" },
          { label: text.status, width: "17%" },
          { label: text.due, width: "22%" },
        ],
        part.items.map((item) => [item.name, item.project, text[item.status], item.date ? format.date(item.date) : ""]),
      ];
    case "milestones":
      return [
        [{ label: text.work }, { label: text.status, width: "20%" }, date(text.date)],
        part.items.map((item) => [item.name, item.is_done ? text.reached : text.planned, format.date(item.date)]),
      ];
    case "reviews":
      return [[{ label: text.work }, date(text.date)], part.items.map((item) => [item.name, format.date(item.date)])];
    case "invoices":
      return [
        [
          { label: text.invoice },
          { label: text.date, width: "21%" },
          { label: text.due, width: "21%" },
          { label: text.total, width: "17%", align: "right" },
          { label: text.still_to_pay, width: "17%", align: "right" },
        ],
        part.items.map((item) => [
          item.kind === "invoice" ? item.number : `${text.credit_note} ${item.number}`,
          format.date(item.date),
          item.due_date ? format.date(item.due_date) : "",
          format.money(item.total, item.currency),
          item.state === "paid" ? text.paid : item.still_to_pay ? format.money(item.still_to_pay, item.currency) : "",
        ]),
      ];
  }
};

const Body = ({ data, ...look }: TBodyProps<TReport>) => {
  const text = CLIENT_REPORT_TEXTS[look.language];
  const shared = { ...look, text };
  const asOf = data.as_of && REPORT_TEXTS[look.language].as_of.replace("{date}", look.format.date(data.as_of));
  const getAbout = (key: TPart["key"]) => (ABOUT_NOW.has(key) ? asOf : undefined);
  return (
    <DocumentPage style={look.style} language={look.language}>
      <DocumentHeading style={look.style} title={text.title.replace("{client}", () => data.client)}>
        {days(data.first_day, data.last_day, look.format)}
      </DocumentHeading>
      {data.text ? <Text style={styles.intro}>{data.text}</Text> : null}
      {data.parts.map((part) => {
        if (part.key === "hours") {
          return (
            <Part key={part.key} title={text.hours} about={getAbout(part.key)}>
              {part.budgets.map((budget, index) => (
                <Hours key={index} {...shared} budget={budget} />
              ))}
            </Part>
          );
        }
        const [columns, rows] = tableOf(part, shared);
        return (
          <Part
            key={part.key}
            title={text[part.key]}
            about={getAbout(part.key)}
            more={part.more ? text.more.replace("{count}", String(part.more)) : undefined}
          >
            <LineTable style={look.style} columns={columns} rows={rows} />
          </Part>
        );
      })}
      {data.is_draft ? (
        <Text style={styles.draft} fixed>
          {text.draft}
        </Text>
      ) : null}
    </DocumentPage>
  );
};

/** What was done for a client in a period. The parts and their order are the same as on the page in the app. */
export const clientReport: TDocumentTemplate<TReport> = {
  schema,
  title: (data, language) => CLIENT_REPORT_TEXTS[language].title.replace("{client}", () => data.client),
  Body,
};
