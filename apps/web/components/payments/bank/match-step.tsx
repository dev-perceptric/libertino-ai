/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
import type { TBankLine, TBankMatch, TBankMatches, TInvoiceRow } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
// local imports
import type { TBankPicks } from "./picks";
import type { TStatementLines } from "./read-statement";

const LEAVE_OUT = "leave_out";

type TOption = { id: string; name: string };
const getId = ({ id }: TOption) => id;
const getName = ({ name }: TOption) => name;

type TLineProps = {
  line: TBankLine;
  currency: string;
  isRecorded: boolean;
  matches: TBankMatch[];
  /** Everything that's still open, for a line we couldn't match */
  invoices: TInvoiceRow[];
  picks: TBankPicks[number];
  onChange: (picks: TBankPicks[number]) => void;
};

function MatchLine({ line, currency, isRecorded, matches, invoices, picks, onChange }: TLineProps) {
  // states
  const [isSearching, setIsSearching] = useState(
    // Coming back to this question shows what they picked by themselves
    picks.some(({ invoice_id }) => !matches.some((match) => match.invoice_id === invoice_id))
  );
  // refs
  const answerRef = useRef<HTMLDivElement>(null);
  const hasSwitched = useRef(false);
  // What was picked of the matches, for who comes back to them
  const suggested = useRef(isSearching ? matches.filter(({ why }) => why === "number") : picks);
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  // derived values
  const amount = formatMoney(line.amount, currency);
  const describe = (number: string, client: string, left: string) =>
    t("payments.bank.invoice", { number, client, amount: formatMoney(left, currency) });

  // The button they pressed is gone, so the keyboard goes on in what took its place
  useEffect(() => {
    if (!hasSwitched.current) return;
    hasSwitched.current = false;
    answerRef.current?.querySelector<HTMLElement>("button, input, [role='checkbox'], [role='combobox']")?.focus();
  }, [isSearching]);

  const showSearch = (isOn: boolean) => {
    hasSwitched.current = true;
    // What was picked stays until they pick another one
    if (isOn) suggested.current = picks;
    else onChange(suggested.current);
    setIsSearching(isOn);
  };

  const toggle = (match: TBankMatch, checked: boolean) => {
    const others = picks.filter(({ invoice_id }) => invoice_id !== match.invoice_id);
    if (!checked) return onChange(others);
    // Two numbers on one line belong together. The other matches are guesses, and only one can be right
    const kept = match.why === "number" ? others.filter(({ invoice_id }) => isByNumber(invoice_id)) : [];
    onChange([...kept, match]);
  };
  const isByNumber = (id: string) => matches.some(({ invoice_id, why }) => invoice_id === id && why === "number");

  const renderAnswer = () => {
    if (isRecorded) return <p className="text-body-xs-regular text-tertiary">{t("payments.bank.before")}</p>;
    if (!matches.length || isSearching)
      return (
        <div ref={answerRef} className="flex w-full max-w-md flex-col items-start gap-2">
          <ComboboxField<string, TOption>
            size="lg"
            label={t("payments.bank.pick_invoice", { amount, date: formatDay(line.date) })}
            hint={matches.length ? undefined : t("payments.bank.no_match")}
            items={[
              { id: LEAVE_OUT, name: t("payments.bank.leave_out") },
              ...invoices.map(({ id, number, client_name, still_to_pay }) => ({
                id,
                name: describe(number, client_name, still_to_pay ?? "0"),
              })),
            ]}
            // Two invoices on one line don't fit in here. Both stay until they pick another one
            value={picks.length > 1 ? null : (picks[0]?.invoice_id ?? LEAVE_OUT)}
            placeholder={picks.map(({ number }) => number).join(", ")}
            onValueChange={(id) => {
              const invoice = invoices.find((row) => row.id === id);
              onChange(invoice ? [{ invoice_id: invoice.id, number: invoice.number, amount: line.amount }] : []);
            }}
            getItemValue={getId}
            getItemLabel={getName}
            empty={t("common.search.no_matches_found")}
            searchLabel={t("common.search.label")}
          />
          {matches.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              stretch="auto"
              label={t("payments.bank.back_to_matches")}
              onClick={() => showSearch(false)}
            />
          )}
        </div>
      );
    return (
      <div ref={answerRef} className="flex flex-col items-start gap-2">
        {matches.map((match) => (
          <CheckboxField
            key={match.invoice_id}
            size="lg"
            label={describe(match.number, match.client_name, match.left)}
            description={t(`payments.bank.why.${match.why}`)}
            aria-label={t("payments.bank.include", {
              amount: formatMoney(match.amount, currency),
              number: match.number,
            })}
            checked={picks.some(({ invoice_id }) => invoice_id === match.invoice_id)}
            onCheckedChange={(checked) => toggle(match, checked)}
          />
        ))}
        <Button
          variant="ghost"
          size="sm"
          stretch="auto"
          label={t("payments.bank.other_invoice")}
          onClick={() => showSearch(true)}
        />
      </div>
    );
  };

  return (
    <li className={cn("flex flex-col gap-3 py-4 first:pt-0", isRecorded && "opacity-70")}>
      <div className="flex items-start justify-between gap-4">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body-sm-medium break-words text-primary">
            {line.text || t("payments.bank.no_text")}
          </span>
          <span className="text-body-xs-regular text-tertiary">{formatDay(line.date)}</span>
        </span>
        <span className="shrink-0 text-body-sm-semibold text-primary tabular-nums">{amount}</span>
      </div>
      {renderAnswer()}
    </li>
  );
}

type Props = {
  found: TStatementLines;
  currency: string;
  matches: TBankMatches;
  invoices: TInvoiceRow[];
  picks: TBankPicks;
  onChange: (index: number, picks: TBankPicks[number]) => void;
};

/** Every payment that came in, with the invoice it's probably for. */
export function MatchStep({ found, currency, matches, invoices, picks, onChange }: Props) {
  const { lines, notIn, unread, otherCurrency } = found;
  // hooks
  const { t } = useTranslation();
  // derived values
  const notes = [
    notIn > 0 && t("payments.bank.not_in", { count: notIn }),
    otherCurrency > 0 && t("payments.bank.other_currency", { count: otherCurrency, currency }),
    unread > 0 && t("payments.bank.unread", { count: unread }),
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col divide-y divide-subtle">
        {matches.lines.map(({ index, is_recorded, matches: rows }) => (
          <MatchLine
            key={index}
            line={lines[index]}
            currency={currency}
            isRecorded={is_recorded}
            matches={rows}
            invoices={invoices}
            picks={picks[index] ?? []}
            onChange={(value) => onChange(index, value)}
          />
        ))}
      </ul>
      {notes.length > 0 && <p className="text-body-xs-regular text-tertiary">{notes.join(" ")}</p>}
    </div>
  );
}
