/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { uniqBy } from "lodash-es";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffFilters, TTimeOffState } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useTimeOffRequests } from "@/hooks/use-time-off";
// local imports
import { DownloadButton } from "./download-button";
import { sortByName } from "./helper";
import { RequestRow } from "./request-row";
import type { useTimeOffAddress } from "./use-address";

const PAGE = 50;
/** How many requests the filter looks at to find the people it offers. */
const LOOKS_AT = 200;
const ALL = "all";

const STATES: TTimeOffState[] = ["waiting", "approved", "sent_back", "withdrawn", "cancelled"];

/** What people asked the reader for: first what waits, and with the filters everything else. */
export function RequestsTab(props: { workspaceSlug: string; address: ReturnType<typeof useTimeOffAddress> }) {
  const { workspaceSlug, address } = props;
  // states
  const [state, setState] = useState<TTimeOffState | typeof ALL>("waiting");
  const [person, setPerson] = useState(ALL);
  const [count, setCount] = useState(PAGE);
  // derived values
  const filters: TTimeOffFilters = {
    scope: "team",
    ...(state === ALL ? {} : { state }),
    ...(person === ALL ? {} : { person }),
  };
  // hooks
  const { data: everything } = useTimeOffRequests(workspaceSlug, { scope: "team" }, LOOKS_AT);
  const { data, error, isValidating, mutate } = useTimeOffRequests(workspaceSlug, filters, count);
  const { t, currentLocale } = useTranslation();
  // derived values
  const people = sortByName(
    uniqBy(everything?.results.map((request) => request.person) ?? [], "id"),
    ({ name }) => name,
    currentLocale
  );

  const renderList = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (data.total === 0) {
      // Nobody asked for anything so far, or only nothing that fits
      const isNew = everything?.total === 0;
      return (
        <EmptyStateDetailed
          align="center"
          assetKey="calendar"
          title={t(isNew || state === "waiting" ? "time_off.requests.empty_waiting" : "time_off.requests.empty_filter")}
          description={t(
            isNew || state === "waiting" ? "time_off.requests.empty_description" : "time_off.requests.empty_filter_hint"
          )}
        />
      );
    }
    return (
      <>
        <ul className="flex flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
          {data.results.map((request) => (
            <RequestRow
              key={request.id}
              request={request}
              href={address.getAddress({ request: request.id })}
              showsPerson
            />
          ))}
        </ul>
        {data.total > data.results.length && (
          <span className="self-start">
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("time.report.show_more")}
              loading={isValidating}
              onClick={() => setCount(count + PAGE)}
            />
          </span>
        )}
      </>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1 sm:max-w-52 [&_button]:min-w-0">
          <SelectField
            size="lg"
            label={t("time_off.requests.state")}
            options={[
              { value: ALL, label: t("time_off.requests.all_states") },
              ...STATES.map((value) => ({ value, label: t(`time_off.states.${value}`) })),
            ]}
            value={state}
            onValueChange={(value) => {
              setState(STATES.find((known) => known === value) ?? ALL);
              setCount(PAGE);
            }}
          />
        </div>
        {people.length > 1 && (
          <div className="min-w-40 flex-1 sm:max-w-52 [&_button]:min-w-0">
            <SelectField
              size="lg"
              label={t("time_off.download.person")}
              options={[
                { value: ALL, label: t("time_off.requests.everyone") },
                ...people.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              value={person}
              onValueChange={(value) => {
                setPerson(value ?? ALL);
                setCount(PAGE);
              }}
            />
          </div>
        )}
        <span className="sm:ml-auto">
          <DownloadButton workspaceSlug={workspaceSlug} filters={filters} total={data?.total ?? 0} />
        </span>
      </div>
      {renderList()}
    </div>
  );
}
