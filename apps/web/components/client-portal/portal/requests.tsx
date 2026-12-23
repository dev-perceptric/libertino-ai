/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { WorkItemsOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
// components
import { PageHead } from "@/components/core/page-title";
// local imports
import { usePortal, usePortalItems } from "./context";
import { PortalHeader } from "./header";
import { PortalItemList } from "./item-list";
import { PortalListLoader, PortalLoadError } from "./load-states";
import { NewRequestButton } from "./new-request-button";

type TRequestTab = "open" | "finished";

export function PortalRequests() {
  // states
  const [tab, setTab] = useState<TRequestTab>("open");
  // hooks
  const { portal } = usePortal();
  const { data: items, error, mutate } = usePortalItems();
  const { t } = useTranslation();
  // derived values
  const finished = items?.filter((item) => item.is_closed || item.status === "done" || item.status === "closed") ?? [];
  const open = items?.filter((item) => !finished.includes(item)) ?? [];
  const shown = tab === "open" ? open : finished;

  return (
    <>
      <PageHead title={`${portal.name} - ${t("client_portal.requests.title")}`} />
      <PortalHeader
        icon={<WorkItemsOutline className="size-4 text-tertiary" />}
        label={t("client_portal.requests.title")}
        action={<NewRequestButton />}
      />
      <div className="shrink-0 border-b border-subtle px-page-x py-2">
        <div className="w-fit">
          <Tabs variant="contained" value={tab} onValueChange={(value) => setTab(value as TRequestTab)}>
            <TabsList aria-label={t("client_portal.requests.title")}>
              <Tab value="open" label={t("client_portal.requests.open", { count: open.length })} />
              <Tab value="finished" label={t("client_portal.requests.finished", { count: finished.length })} />
            </TabsList>
          </Tabs>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {items ? (
          shown.length > 0 ? (
            <PortalItemList items={shown} />
          ) : (
            <EmptyStateCompact
              assetKey="work-item"
              title={
                tab === "open"
                  ? t("client_portal.requests.empty_title")
                  : t("client_portal.requests.finished_empty_title")
              }
              description={
                tab === "open"
                  ? t("client_portal.requests.empty_description")
                  : t("client_portal.requests.finished_empty_description")
              }
              customButton={tab === "open" ? <NewRequestButton /> : undefined}
              rootClassName="px-4 py-10"
            />
          )
        ) : (
          <div className="px-page-x py-4">
            {error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}
          </div>
        )}
      </div>
    </>
  );
}
