/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ComponentType } from "react";
import {
  BillingsOutline,
  BuildingOutline,
  CalendarOutline,
  DollarOutline,
  FileOutline,
  MembersOutline,
  PieOutline,
  ReceiptOutline,
  TimelineOutline,
} from "@makeplane/propel/icons";
// plane imports
import type { TRecordSearchKey, TRecordSearchResult } from "@plane/types";

type TRecordKind = {
  icon: ComponentType<{ className?: string }>;
  /** The key of its name, for many of them */
  label: string;
  /** Behind the workspace in the address. Opens this one, on its own page or next to the list. */
  path: (record: Pick<TRecordSearchResult, "id" | "deal_id" | "first_day" | "person_id">) => string;
};

export const RECORD_KINDS: Record<TRecordSearchKey, TRecordKind> = {
  client: { icon: BuildingOutline, label: "client_portal.clients.title", path: ({ id }) => `clients/${id}/` },
  contact: { icon: MembersOutline, label: "contacts.title", path: ({ id }) => `contacts/?contact=${id}` },
  deal: { icon: DollarOutline, label: "deals.title", path: ({ id }) => `deals/${id}/` },
  proposal: {
    icon: FileOutline,
    label: "proposals.title",
    path: ({ id, deal_id: dealId }) => (dealId ? `deals/${dealId}/proposals/${id}/` : "deals/"),
  },
  budget: { icon: PieOutline, label: "budgets.title", path: ({ id }) => `budgets/${id}/` },
  expense: { icon: BillingsOutline, label: "expenses.title", path: ({ id }) => `expenses/?expense=${id}` },
  invoice: { icon: ReceiptOutline, label: "invoices.title", path: ({ id }) => `invoices/${id}/` },
  booking: {
    icon: TimelineOutline,
    label: "record_activity.types.booking",
    // The plan of that person, in the week it starts
    path: ({ first_day: from, person_id: person }) => {
      const query = new URLSearchParams({ ...(from && { from }), ...(person && { person }) });
      return `planning/${query.size ? `?${query.toString()}` : ""}`;
    },
  },
  time_off: { icon: CalendarOutline, label: "time_off.title", path: ({ id }) => `time-off/?request=${id}` },
};
