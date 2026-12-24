/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import {
  AnalyticsOutline,
  ArchiveOutline,
  BuildingOutline,
  CalendarOutline,
  BillingsOutline,
  MembersOutline,
  CyclesOutline,
  DollarOutline,
  DraftsOutline,
  HomeOutline,
  DashboardsOutline,
  InboxOutline,
  MultipleStickyOutline,
  PieOutline,
  ProjectsOutline,
  ReceiptOutline,
  TimelineOutline,
  TimeTrackingOutline,
  ViewsOutline,
  YourWorkOutline,
} from "@makeplane/propel/icons";
import { cn } from "@plane/utils";

export const getSidebarNavigationItemIcon = (key: string, className: string = "") => {
  switch (key) {
    case "home":
      return <HomeOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "inbox":
      return <InboxOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "projects":
      return <ProjectsOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "deals":
      return <DollarOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "contacts":
      return <MembersOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "clients":
      return <BuildingOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "dashboards":
      return <DashboardsOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "time":
      return <TimeTrackingOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "budgets":
      return <PieOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "expenses":
      return <BillingsOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "planning":
      return <TimelineOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "time_off":
      return <CalendarOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "invoices":
      return <ReceiptOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "views":
      return <ViewsOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "active_cycles":
      return <CyclesOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "reports":
    case "analytics":
      return <AnalyticsOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "your_work":
      return <YourWorkOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "drafts":
      return <DraftsOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "archives":
      return <ArchiveOutline className={cn("size-4 flex-shrink-0", className)} />;
    case "stickies":
      return <MultipleStickyOutline className={cn("size-4 flex-shrink-0", className)} />;
  }
};
