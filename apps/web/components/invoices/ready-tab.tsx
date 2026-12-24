/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { chunk } from "lodash-es";
import Link from "next/link";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { CalendarOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TReadyClient } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { useMoney } from "@/components/budgets/helper";
import { parseDay, today, toPayloadDate, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { invoiceService, useReady } from "@/hooks/use-invoices";
// local imports
import { useMonth } from "./helper";
import { getReviewPath } from "./review";

/** In the first days of a month people bill the month before. */
const DAYS_FOR_LAST_MONTH = 10;
/** Drafts are made a few at a time, so people see how far it is. */
const CLIENTS_AT_ONCE = 5;

const getStartDay = () => {
  const day = parseDay(today());
  if (day.getDate() > DAYS_FOR_LAST_MONTH) return today();
  // The day before the first one
  return toPayloadDate(new Date(day.getFullYear(), day.getMonth(), 0));
};

/** Someone who pays in two currencies gets two invoices. */
const getKey = ({ client_id, currency }: Pick<TReadyClient, "client_id" | "currency">) => `${client_id}_${currency}`;

type TMade = { ids: string[]; errors: Record<string, string> };

function ReadyClient(props: {
  workspaceSlug: string;
  client: TReadyClient;
  isPicked: boolean;
  isBusy: boolean;
  error?: string;
  onPick: (isPicked: boolean) => void;
}) {
  const { workspaceSlug, client, isPicked, isBusy, error, onPick } = props;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const formatMonth = useMonth();
  // derived values
  const problems = {
    address: { text: t("invoices.ready.no_address"), action: t("invoices.ready.fill_in") },
    recipient: { text: t("invoices.ready.no_recipient"), action: t("invoices.ready.pick_who") },
  };
  const problem = client.problem && problems[client.problem];

  const describe = ({ key, month, minutes, text }: TReadyClient["budgets"][number]["choices"][number]) => {
    if (key === "month" && month) return formatMonth(month);
    if (key === "hours") return t("invoices.ready.hours", { hours: formatDuration(minutes) });
    if (key === "expenses") return t("expenses.title");
    if (key === "plan_part") return text;
    return t(key === "part" ? "invoices.ready.part" : "invoices.ready.rest");
  };

  return (
    <li className="flex gap-3 p-3 sm:p-4">
      <span className="flex h-6 items-center">
        <Checkbox
          aria-label={t("invoices.ready.select", { client: `${client.client_name} ${client.currency}` })}
          checked={isPicked}
          disabled={isBusy}
          onCheckedChange={(checked) => onPick(checked)}
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-baseline justify-between gap-4">
          <Link
            href={`/${workspaceSlug}/clients/${client.client_id}/?tab=billing`}
            className="min-w-0 text-body-sm-medium break-words text-primary hover:underline"
          >
            {client.client_name}
          </Link>
          <span className="shrink-0 text-body-sm-semibold text-primary tabular-nums">
            {formatMoney(client.amount, client.currency)}
          </span>
        </div>
        <ul className="flex flex-col gap-1">
          {client.budgets.map((budget) => (
            <li key={budget.id} className="flex justify-between gap-4 text-body-xs-regular text-tertiary">
              <span className="min-w-0 break-words">
                <span className="text-secondary">{budget.name}</span>
                {" · "}
                {budget.choices.map(describe).join(" · ")}
              </span>
              {client.budgets.length > 1 && (
                <span className="shrink-0 tabular-nums">{formatMoney(budget.amount, client.currency)}</span>
              )}
            </li>
          ))}
        </ul>
        {client.waiting_minutes > 0 && (
          <p className="text-body-xs-regular text-tertiary">
            {t("invoices.ready.waiting", { hours: formatDuration(client.waiting_minutes) })}
          </p>
        )}
        {problem && (
          <p className="text-body-xs-regular text-warning-primary">
            {problem.text}{" "}
            <Link href={`/${workspaceSlug}/clients/${client.client_id}/?tab=billing`} className="underline">
              {problem.action}
            </Link>
          </p>
        )}
        {error && (
          <p className="text-body-xs-regular text-danger-primary">{t("invoices.ready.not_made", { reason: error })}</p>
        )}
      </div>
    </li>
  );
}

/** Everything that isn't invoiced yet up to a day, by client, and drafts for all of them at once. */
export function ReadyTab(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [until, setUntil] = useState(getStartDay);
  const [unpicked, setUnpicked] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | undefined>();
  const [made, setMade] = useState<TMade>({ ids: [], errors: {} });
  // hooks
  const { data: ready, error, mutate } = useReady(workspaceSlug, until);
  const { data: profile } = useUserProfile();
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  // derived values
  const clients = ready?.clients ?? [];
  const picked = clients.filter((client) => !unpicked.includes(getKey(client)));
  const isBusy = Boolean(progress);

  const handleMake = async () => {
    const result: TMade = { ids: [], errors: {} };
    setProgress({ done: 0, total: picked.length });
    for (const part of chunk(picked, CLIENTS_AT_ONCE)) {
      try {
        const data = {
          until,
          clients: part.map(({ client_id, currency, budgets }) => ({
            client_id,
            currency,
            budget_ids: budgets.map(({ id }) => id),
          })),
        };
        // oxlint-disable-next-line no-await-in-loop -- a few at a time, to show how far it is
        const { results } = await invoiceService.createDrafts(workspaceSlug, data, today());
        for (const row of results) {
          result.ids.push(...row.invoice_ids);
          if (row.error) result.errors[getKey(row)] = row.error;
        }
      } catch (problem) {
        // The others still get theirs
        const message = getErrorMessage(problem, t("client_portal.common.try_again"));
        for (const client of part) result.errors[getKey(client)] = message;
      }
      setProgress((current) => current && { ...current, done: current.done + part.length });
    }
    setMade(result);
    await mutate().catch(() => undefined);
    setProgress(undefined);
  };

  const renderClients = () => {
    if (!ready) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!clients.length)
      return (
        <EmptyStateCompact
          assetKey="estimate"
          title={t("invoices.ready.empty_title")}
          description={t("invoices.ready.empty_description")}
          rootClassName="rounded-lg border border-subtle py-10"
        />
      );
    return (
      <div className="flex flex-col overflow-hidden rounded-lg border border-subtle bg-layer-2">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle px-3 py-2.5 sm:px-4">
          <label className="flex min-h-6 items-center gap-3 text-body-xs-medium text-secondary">
            <Checkbox
              checked={picked.length === clients.length}
              indeterminate={picked.length > 0 && picked.length < clients.length}
              disabled={isBusy}
              onCheckedChange={(checked) => setUnpicked(checked ? [] : clients.map(getKey))}
            />
            {t("invoices.ready.select_all")}
          </label>
          <Button
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("invoices.ready.make", { count: picked.length })}
            disabled={!picked.length}
            loading={isBusy}
            onClick={() => void handleMake()}
          />
        </div>
        <ul className="flex flex-col divide-y divide-subtle">
          {clients.map((client) => {
            const key = getKey(client);
            return (
              <ReadyClient
                key={key}
                workspaceSlug={workspaceSlug}
                client={client}
                isPicked={!unpicked.includes(key)}
                isBusy={isBusy}
                error={made.errors[key]}
                onPick={(isPicked) =>
                  setUnpicked((current) => (isPicked ? current.filter((row) => row !== key) : [...current, key]))
                }
              />
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1 basis-64 text-body-sm-regular text-tertiary">{t("invoices.ready.description")}</p>
        <fieldset className="flex items-center gap-3" disabled={isBusy}>
          <legend className="float-left text-body-xs-regular whitespace-nowrap text-secondary">
            {t("invoices.ready.until")}
          </legend>
          <DateSelect
            variant="select-md"
            value={parseDay(until)}
            onChange={(date) => date && setUntil(toPayloadDate(date))}
            weekStartsOn={profile?.start_of_the_week}
            placeholder={t("invoices.ready.until")}
            icon={<CalendarOutline className="size-4" />}
          />
        </fieldset>
      </div>
      <div role="status" className="empty:hidden">
        {progress && (
          <div className="flex flex-col gap-2 rounded-lg border border-subtle p-4">
            <span className="flex flex-wrap justify-between gap-2 text-body-sm-regular text-secondary">
              <span className="text-body-sm-medium text-primary">{t("invoices.ready.making")}</span>
              {t("invoices.ready.making_count", progress)}
            </span>
            <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-layer-3">
              <span
                className="block h-full rounded-full bg-accent-primary transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${(progress.done / progress.total) * 100}%` }}
              />
            </span>
          </div>
        )}
        {!progress && made.ids.length > 0 && (
          <Banner
            placement="inline"
            variant="info"
            title={t("invoices.ready.made", { count: made.ids.length })}
            actions={
              <Button
                variant="primary"
                size="sm"
                stretch="auto"
                nativeButton={false}
                label={t("invoices.ready.review")}
                render={<Link href={getReviewPath(workspaceSlug, made.ids)} />}
              />
            }
          />
        )}
      </div>
      {renderClients()}
      {ready && ready.unplaced.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-body-md-semibold text-primary">{t("invoices.ready.not_on_budget_title")}</h2>
            <p className="text-body-xs-regular text-tertiary">{t("invoices.ready.not_on_budget_description")}</p>
          </div>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2">
            {ready.unplaced.map((row) => (
              <li
                key={`${row.client_id}_${row.currency}`}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 p-3 sm:px-4"
              >
                <span className="flex min-w-0 flex-1 basis-56 flex-col">
                  <span className="text-body-sm-medium break-words text-primary">{row.client_name}</span>
                  <span className="text-body-xs-regular text-tertiary">
                    {t("invoices.ready.not_on_budget", {
                      hours: formatDuration(row.minutes),
                      amount: formatMoney(row.amount, row.currency),
                    })}
                  </span>
                </span>
                <Button
                  variant="secondary"
                  size="lg"
                  stretch="auto"
                  nativeButton={false}
                  label={t(row.budget_ids.length ? "invoices.ready.place" : "invoices.ready.make_budget")}
                  render={
                    <Link
                      href={`/${workspaceSlug}/budgets/${row.budget_ids[0] ? `${row.budget_ids[0]}/?tab=time` : ""}`}
                    />
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
