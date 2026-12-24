/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useRef, useState } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { AttachOutline } from "@makeplane/propel/icons";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardChoices, WizardTextArea } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TBankMatches, TBankRecorded, TInvoiceRow } from "@plane/types";
// components
import { useDay, useNumbers } from "@/components/budgets/helper";
import { getIntlLocale, today } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { invoiceService } from "@/hooks/use-invoices";
import { paymentsService } from "@/hooks/use-payments";
import { useInvoiceTotals } from "@/hooks/use-who-owes";
// local imports
import { ColumnsStep } from "./columns-step";
import { MatchStep } from "./match-step";
import type { TBankPicks } from "./picks";
import { getFirstPicks, toBankPayments } from "./picks";
import type { TDateOrder, TStatementColumns } from "./read-statement";
import { getUnclearDate, readDate, readLines, readStatement } from "./read-statement";

const MOST_LINES = 500;
const PAGE_SIZE = 100;
const MOST_BYTES = 5_000_000;

type Props = { workspaceSlug: string; isOpen: boolean; onClose: () => void };

/** All invoices that are still open in a currency, to pick from by hand. */
const loadOpen = async (workspaceSlug: string, currency: string, found: TInvoiceRow[] = []): Promise<TInvoiceRow[]> => {
  const { results, total } = await invoiceService.invoices(workspaceSlug, {
    state: "open,overdue",
    offset: found.length,
    limit: PAGE_SIZE,
    today: today(),
  });
  const all = [...found, ...results];
  if (results.length && all.length < total) return loadOpen(workspaceSlug, currency, all);
  return all.filter((invoice) => invoice.currency === currency && invoice.kind === "invoice");
};

/** Reads a file as text. Older programs of banks don't save it as UTF-8. */
const readFile = async (file: File): Promise<string> => {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

type TMatched = { matches: TBankMatches; invoices: TInvoiceRow[] };

function BankSteps({ workspaceSlug, isOpen, onClose, onRestart }: Props & { onRestart: () => void }) {
  // states
  const [pasted, setPasted] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | undefined>();
  const [isFileWrong, setIsFileWrong] = useState(false);
  const [ownColumns, setOwnColumns] = useState<TStatementColumns | undefined>();
  const [ownCurrency, setOwnCurrency] = useState<string | undefined>();
  const [order, setOrder] = useState<TDateOrder>();
  const [matched, setMatched] = useState<TMatched | undefined>();
  const [picks, setPicks] = useState<TBankPicks>({});
  const [result, setResult] = useState<(TBankRecorded & { numbers: string[] }) | undefined>();
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // store hooks
  const { currentWorkspace } = useWorkspace();
  // hooks
  const { t, currentLocale } = useTranslation();
  const { separators } = useNumbers();
  const formatDay = useDay();
  const { mutate: mutateAll } = useSWRConfig();
  const { data: totals } = useInvoiceTotals(isOpen ? workspaceSlug : "", {});
  // derived values
  const text = file?.text ?? pasted;
  const locale = getIntlLocale(currentLocale);
  const statement = useMemo(() => readStatement(text, separators, locale), [text, separators, locale]);
  const columns = ownColumns ?? statement?.columns;
  const open = totals?.currencies.filter(({ open: notDue, overdue }) => notDue.count + overdue.count > 0) ?? [];
  const known = statement?.currency ?? (open.length === 1 ? open[0].currency : undefined);
  const currency = ownCurrency ?? known ?? open[0]?.currency ?? currentWorkspace?.currency ?? "USD";
  const unclearDate = statement && getUnclearDate(statement, columns?.date);
  const found = useMemo(
    () => statement && columns && readLines(statement, columns, { currency, order, separators, locale }),
    [statement, columns, currency, order, separators, locale]
  );
  const asksColumns = statement && !(statement.isClear && known);

  /** Another file means other answers. */
  const startOver = () => {
    setOwnColumns(undefined);
    setOwnCurrency(undefined);
    setOrder(undefined);
    setIsFileWrong(false);
  };

  const handleFile = async (picked: File) => {
    startOver();
    setFile(undefined);
    const content = picked.size > MOST_BYTES ? "" : await readFile(picked);
    if (readStatement(content, separators, locale)) setFile({ name: picked.name, text: content });
    else setIsFileWrong(true);
  };

  const checkLines = (): string | undefined => {
    if (!found?.lines.length) return t("payments.bank.nothing_in");
    return found.lines.length > MOST_LINES ? t("payments.bank.too_many") : undefined;
  };

  const checkText = (): string | undefined => {
    if (isFileWrong) return t("payments.bank.file_failed");
    if (!text.trim()) return t("payments.bank.paste_required");
    if (!statement) return t("payments.bank.file_failed");
    // A date or a column that isn't clear yet can still change this
    return asksColumns || unclearDate ? undefined : checkLines();
  };

  const match = async (): Promise<string | undefined> => {
    if (!found) return undefined;
    try {
      const [matches, invoices] = await Promise.all([
        paymentsService.match(workspaceSlug, { currency, lines: found.lines }),
        loadOpen(workspaceSlug, currency),
      ]);
      setMatched({ matches, invoices });
      setPicks(getFirstPicks(matches));
      return undefined;
    } catch (problem) {
      return (problem as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again");
    }
  };

  const describeDate = (value: "day" | "month") => {
    const day = readDate(unclearDate ?? "", value, locale);
    return { value, label: day ? formatDay(day) : "" };
  };

  const questions: TWizardStep[] = [
    {
      id: "paste",
      title: t("payments.bank.paste_question"),
      description: t("payments.bank.paste_description"),
      shortcut: "mod-enter",
      validate: checkText,
      content: (
        <div className="flex flex-col items-start gap-4">
          {file ? (
            <p role="status" className="text-body-md-medium break-all text-primary">
              {t("payments.bank.picked", { name: file.name, count: statement?.rows.length ?? 0 })}
            </p>
          ) : (
            <WizardTextArea
              value={pasted}
              placeholder={t("payments.bank.paste")}
              spellCheck={false}
              onChange={(value) => {
                startOver();
                setPasted(value);
              }}
            />
          )}
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            hidden
            onChange={(e) => {
              const [picked] = Array.from(e.target.files ?? []);
              // Picking the same file twice should work
              e.target.value = "";
              if (picked) void handleFile(picked);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              icon={<Icon icon={AttachOutline} />}
              label={t(file ? "payments.bank.other_file" : "payments.bank.pick_file")}
              onClick={() => inputRef.current?.click()}
            />
            {file && (
              <Button
                variant="ghost"
                size="lg"
                stretch="auto"
                label={t("payments.bank.paste_instead")}
                onClick={() => {
                  startOver();
                  setFile(undefined);
                }}
              />
            )}
          </div>
        </div>
      ),
    },
    ...(asksColumns && columns
      ? [
          {
            id: "columns",
            title: t("payments.bank.columns_question"),
            description: t("payments.bank.columns_description"),
            shortcut: "mod-enter" as const,
            validate: () => {
              if (columns.date === undefined || columns.amount === undefined)
                return t("payments.bank.columns_required");
              return unclearDate ? undefined : checkLines();
            },
            content: (
              <ColumnsStep
                statement={statement}
                columns={columns}
                currency={currency}
                onChange={setOwnColumns}
                onChangeCurrency={setOwnCurrency}
              />
            ),
          },
        ]
      : []),
    ...(unclearDate
      ? [
          {
            id: "dates",
            title: t("payments.bank.dates_question"),
            description: t("payments.bank.dates_description", { date: unclearDate }),
            validate: () => (order ? checkLines() : t("payments.bank.dates_required")),
            content: (
              <WizardChoices
                options={[describeDate("day"), describeDate("month")]}
                value={order}
                onChange={(value) => setOrder(value === "month" ? "month" : "day")}
              />
            ),
          },
        ]
      : []),
  ];
  const payments = found && matched ? toBankPayments(found.lines, matched.matches, picks) : [];
  const steps: TWizardStep[] = [
    // Whatever comes right before the matches looks them up
    ...questions.slice(0, -1),
    ...questions.slice(-1).map((step) => Object.assign(step, { onContinue: match })),
    {
      id: "match",
      title: t("payments.bank.match_question"),
      description: t("payments.bank.match_description"),
      shortcut: "mod-enter",
      validate: () => (payments.length ? undefined : t("payments.bank.pick_one")),
      content: matched && found && (
        <MatchStep
          found={found}
          currency={currency}
          matches={matched.matches}
          invoices={matched.invoices}
          picks={picks}
          onChange={(index, value) => setPicks((current) => ({ ...current, [index]: value }))}
        />
      ),
    },
  ];

  const handleSubmit = async () => {
    try {
      const recorded = await paymentsService.recordMany(workspaceSlug, payments, today());
      setResult({ ...recorded, numbers: Object.values(picks).flatMap((rows) => rows.map(({ number }) => number)) });
      void mutateAll((key) => typeof key === "string" && key.startsWith("TIME_TRACKING"));
      return undefined;
    } catch (problem) {
      const { error } = (problem ?? {}) as { error?: string };
      return { message: error ?? t("client_portal.common.try_again") };
    }
  };

  const renderResult = () => {
    if (!result?.failed.length) return t("payments.bank.done_description");
    return (
      <>
        {t("payments.bank.not_recorded")}
        {result.failed.map(({ index, error }) => (
          <span key={index} className="block break-words">
            {result.numbers[index]}: {error}
          </span>
        ))}
      </>
    );
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("payments.bank.title")}
      steps={steps}
      submitLabel={payments.length ? t("payments.bank.record", { count: payments.length }) : t("payments.record.save")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={Boolean(text.trim())}
      done={{
        title: result?.recorded ? t("payments.bank.done", { count: result.recorded }) : t("payments.bank.done_none"),
        description: renderResult(),
        primaryAction: { label: t("payments.bank.to_invoices"), onClick: onClose },
      }}
    />
  );
}

/** Takes payments over from a bank statement. The file itself never leaves the browser. */
export function BankWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <BankSteps key={run} {...props} onRestart={restart} />;
}
