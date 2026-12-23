/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequest } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useMySums, useTimeOffRequests } from "@/hooks/use-time-off";
// local imports
import { DownloadButton } from "./download-button";
import { isComingUp } from "./helper";
import { RequestRow } from "./request-row";
import { SentBackActions } from "./sent-back-actions";
import { SickButton } from "./sick-button";
import { SickCard } from "./sick-card";
import { Sums } from "./sums";
import type { useTimeOffAddress } from "./use-address";

const PAGE = 50;

type Props = {
  workspaceSlug: string;
  address: ReturnType<typeof useTimeOffAddress>;
  onAsk: () => void;
};

/** The reader's own days: what's left, what comes and what was. */
export function MyTimeOff(props: Props) {
  const { workspaceSlug, address, onAsk } = props;
  // states
  const [count, setCount] = useState(PAGE);
  // hooks
  const { data: sums, error: sumsError, mutate: reloadSums } = useMySums(workspaceSlug);
  const { data, error, isValidating, mutate } = useTimeOffRequests(workspaceSlug, { scope: "mine" }, count);
  const { t } = useTranslation();

  if (!sums || !data) {
    if (!sumsError && !error) return <PortalListLoader />;
    return <PortalLoadError onRetry={() => void Promise.all([reloadSums(), mutate()])} />;
  }

  // derived values
  const { results, total } = data;
  const sentBack = results.filter(({ state }) => state === "sent_back");
  // What comes next is on top
  const comingUp = sortBy(results.filter(isComingUp), "first_day");
  const earlier = results.filter((request) => request.state !== "sent_back" && !isComingUp(request));

  const renderList = (title: string, requests: TTimeOffRequest[]) =>
    requests.length > 0 && (
      <section className="flex flex-col gap-2">
        <h2 className="text-body-sm-semibold text-primary">{title}</h2>
        <ul className="flex flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
          {requests.map((request) => (
            <RequestRow key={request.id} request={request} href={address.getAddress({ request: request.id })}>
              {request.state === "sent_back" && <SentBackActions workspaceSlug={workspaceSlug} request={request} />}
            </RequestRow>
          ))}
        </ul>
      </section>
    );

  return (
    <div className="flex flex-col gap-6">
      <span className="empty:hidden md:hidden">
        <SickButton workspaceSlug={workspaceSlug} isWide />
      </span>
      <SickCard workspaceSlug={workspaceSlug} />
      {renderList(t("time_off.mine.sent_back"), sentBack)}
      <Sums sums={sums.sums} />
      {total === 0 ? (
        <EmptyStateDetailed
          align="center"
          assetKey="cycle"
          title={t("time_off.mine.empty_title")}
          description={
            sums.asks.length === 1
              ? t("time_off.mine.empty_description", { name: sums.asks[0] })
              : t("time_off.mine.empty_description_many")
          }
          actions={[{ label: t("time_off.ask"), variant: "primary", onClick: onAsk }]}
        />
      ) : (
        <>
          {renderList(t("time_off.mine.coming_up"), comingUp)}
          {renderList(t("time_off.mine.earlier"), earlier)}
          <div className="flex flex-wrap items-center gap-2">
            {total > results.length && (
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                label={t("time.report.show_more")}
                loading={isValidating}
                onClick={() => setCount(count + PAGE)}
              />
            )}
            <DownloadButton workspaceSlug={workspaceSlug} filters={{ scope: "mine" }} total={total} />
          </div>
        </>
      )}
    </div>
  );
}
