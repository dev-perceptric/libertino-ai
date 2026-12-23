/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TPortalItem } from "@plane/types";
import { renderFormattedDate } from "@plane/utils";
// components
import { ListItem } from "@/components/core/list";
// local imports
import { ClientStatusBadge } from "../common/status-badge";
import { usePortal } from "./context";

function PortalItemRow(props: { item: TPortalItem }) {
  const { item } = props;
  // refs
  const rowRef = useRef<HTMLDivElement>(null);
  // hooks
  const { portal, getPath, isTheirsToAnswer } = usePortal();
  const { t } = useTranslation();
  // derived values
  const isFinished = item.status === "done" || item.status === "closed";
  const projectClosed = t("client_portal.item.project_closed_badge");
  const details = [
    portal.companies.length > 1 ? item.company_name : null,
    item.due_date ? t("client_portal.item.due", { date: renderFormattedDate(item.due_date) ?? "" }) : null,
    item.is_closed && isFinished ? projectClosed : null,
  ].filter(Boolean);

  return (
    <ListItem
      parentRef={rowRef}
      title={item.name}
      itemLink={getPath(`requests/${item.id}`)}
      prependTitleElement={<span className="text-caption-md-regular whitespace-nowrap text-tertiary">{item.key}</span>}
      className="!min-h-11 !flex-row !gap-3 !py-0"
      actionItemContainerClassName="!w-auto !flex-nowrap"
      actionableItems={
        <>
          {details.length > 0 && (
            <span className="hidden text-caption-md-regular whitespace-nowrap text-tertiary sm:block">
              {details.join(" · ")}
            </span>
          )}
          {item.is_closed && !isFinished ? (
            <Badge variant="neutral" size="sm" label={projectClosed} />
          ) : (
            <ClientStatusBadge status={item.status} audience="client" isForOthers={!isTheirsToAnswer(item)} />
          )}
        </>
      }
    />
  );
}

export function PortalItemList(props: { items: TPortalItem[] }) {
  const { items } = props;

  return (
    <div className="flex flex-col">
      {items.map((item) => (
        <PortalItemRow key={item.id} item={item} />
      ))}
    </div>
  );
}
