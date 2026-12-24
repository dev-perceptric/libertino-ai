/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceRow } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import { useElementWidth } from "@/hooks/use-element-width";
// local imports
import { InvoiceStateBadge } from "./state-badge";

/** The table fits in this width in every language. With less, each invoice gets a card. */
const TABLE_WIDTH = 760;

type TRowProps = { workspaceSlug: string; invoice: TInvoiceRow };

const useSubline = () => {
  const { t } = useTranslation();
  return ({ kind, credits, replaces }: TInvoiceRow) =>
    [
      kind === "credit_note" && t("invoices.credit_note"),
      credits && t("invoices.list.for_invoice", { number: credits.number }),
      replaces && t("invoices.sent.replaces", { number: replaces.number }),
    ]
      .filter(Boolean)
      .join(" · ");
};

function NumberLink({ workspaceSlug, invoice }: TRowProps) {
  // hooks
  const { t } = useTranslation();
  const getSubline = useSubline();
  // derived values
  const subline = getSubline(invoice);

  return (
    <span className="flex min-w-0 flex-col">
      <Link
        href={`/${workspaceSlug}/invoices/${invoice.id}/`}
        className="truncate text-body-xs-medium text-primary tabular-nums hover:underline"
      >
        {invoice.number || t("invoices.draft")}
      </Link>
      {subline && <span className="truncate text-caption-md-regular text-tertiary">{subline}</span>}
    </span>
  );
}

function Total({ invoice }: Pick<TRowProps, "invoice">) {
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  // derived values
  const { total, currency, still_to_pay } = invoice;
  // Something is paid or credited already
  const isLess = Number(still_to_pay) > 0 && Number(still_to_pay) !== Number(total);

  return (
    <span className="flex flex-col items-end whitespace-nowrap tabular-nums">
      <span className="text-body-xs-medium text-primary">{formatMoney(total, currency)}</span>
      {isLess && still_to_pay && (
        <span className="text-caption-md-regular text-tertiary">
          {t("invoices.list.left_to_pay", { amount: formatMoney(still_to_pay, currency) })}
        </span>
      )}
    </span>
  );
}

type Props = {
  workspaceSlug: string;
  invoices: TInvoiceRow[];
  total: number;
  /** On the page of a client it's always the same one. */
  hasClient?: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
};

export function InvoiceTable(props: Props) {
  const { workspaceSlug, invoices, total, hasClient = true, isLoadingMore, onLoadMore } = props;
  // hooks
  const { ref, width = 0 } = useElementWidth();
  const { t } = useTranslation();
  const formatDay = useDay();

  const renderDay = (day: string | null) => (
    <span className="text-body-xs-regular whitespace-nowrap text-secondary">{day ? formatDay(day) : "–"}</span>
  );

  const columns: DataTableColumn<TInvoiceRow>[] = [
    {
      key: "number",
      content: t("invoices.list.number"),
      tdRender: (invoice) => (
        <span className="flex max-w-56 min-w-28 py-0.5">
          <NumberLink workspaceSlug={workspaceSlug} invoice={invoice} />
        </span>
      ),
    },
    ...(hasClient
      ? [
          {
            key: "client",
            content: t("invoices.list.client"),
            tdRender: ({ client_name }: TInvoiceRow) => (
              <span className="block max-w-56 truncate text-body-xs-regular text-secondary" title={client_name}>
                {client_name}
              </span>
            ),
          },
        ]
      : []),
    { key: "date", content: t("invoices.list.date"), tdRender: ({ date }) => renderDay(date) },
    { key: "due", content: t("invoices.list.due"), tdRender: ({ due_date }) => renderDay(due_date) },
    {
      key: "state",
      content: t("invoices.state.label"),
      tdRender: (invoice) => <InvoiceStateBadge invoice={invoice} />,
    },
    {
      key: "total",
      content: t("invoices.list.total"),
      thRender: () => <span className="block w-full text-end">{t("invoices.list.total")}</span>,
      tdRender: (invoice) => <Total invoice={invoice} />,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div ref={ref} className="w-full">
        {width >= TABLE_WIDTH ? (
          <DataTable<TInvoiceRow> columns={columns} data={invoices} keyExtractor={({ id }) => id} />
        ) : (
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2">
            {invoices.map((invoice) => (
              <li key={invoice.id} className="relative flex flex-col gap-2 p-3 hover:bg-layer-2-hover">
                <div className="flex items-start justify-between gap-3">
                  {/* The whole card opens it */}
                  <span className="min-w-0 [&_a]:after:absolute [&_a]:after:inset-0">
                    <NumberLink workspaceSlug={workspaceSlug} invoice={invoice} />
                    {hasClient && (
                      <span className="block truncate text-body-xs-regular text-secondary">{invoice.client_name}</span>
                    )}
                  </span>
                  <Total invoice={invoice} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <InvoiceStateBadge invoice={invoice} />
                  {invoice.due_date && (
                    <span className="text-caption-md-regular text-tertiary">
                      {t("invoices.list.due")}: {formatDay(invoice.due_date)}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {invoices.length < total && (
        <div>
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("time.report.show_more")}
            loading={isLoadingMore}
            onClick={onLoadMore}
          />
        </div>
      )}
    </div>
  );
}
