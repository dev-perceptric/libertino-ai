/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";
import useSWR from "swr";
// plane imports
import type { TPortal, TPortalItem } from "@plane/types";
import { getFileURL } from "@plane/utils";
// services
import { PortalService } from "@/services/client-portal";

export const portalService = new PortalService();

type TPortalContext = {
  slug: string;
  portal: TPortal;
  /** The company a team member looks at the portal as. */
  preview: string | undefined;
  /** A link inside the portal. Keeps the preview going. */
  getPath: (path?: string) => string;
  getFileUrl: (url: string, inline?: boolean) => string;
  /** Reviews of this item are the reader's to answer. A preview shows it as someone who can. */
  isTheirsToAnswer: (item: TPortalItem) => boolean;
};

const PortalContext = createContext<TPortalContext | undefined>(undefined);

export function PortalProvider(props: {
  slug: string;
  portal: TPortal;
  preview: string | undefined;
  children: ReactNode;
}) {
  const { slug, portal, preview, children } = props;

  const value = useMemo<TPortalContext>(
    () => ({
      slug,
      portal,
      preview,
      getPath: (path = "") => `/portal/${slug}/${path ? `${path}/` : ""}${preview ? `?preview=${preview}` : ""}`,
      getFileUrl: (url, inline = false) => {
        // Links the team pasted open as they are
        if (!url.startsWith("/")) return url;
        const [path, query] = url.split("?");
        const params = new URLSearchParams(query);
        if (inline) params.set("inline", "1");
        if (preview) params.set("preview", preview);
        const search = params.toString();
        return getFileURL(search ? `${path}?${search}` : path) ?? "";
      },
      isTheirsToAnswer: (item) => Boolean(preview) || item.can_answer,
    }),
    [slug, portal, preview]
  );

  return <PortalContext.Provider value={value}>{children}</PortalContext.Provider>;
}

export const usePortal = () => {
  const context = useContext(PortalContext);
  if (!context) throw new Error("usePortal must be used inside PortalProvider");
  return context;
};

export const usePortalItems = () => {
  const { slug, preview } = usePortal();
  return useSWR(`PORTAL_ITEMS_${slug}_${preview ?? ""}`, () => portalService.items(slug, preview));
};

export const usePortalUpdates = () => {
  const { slug, preview } = usePortal();
  return useSWR(`PORTAL_UPDATES_${slug}_${preview ?? ""}`, () => portalService.updates(slug, preview));
};

export const usePortalMilestones = () => {
  const { slug, preview } = usePortal();
  return useSWR(`PORTAL_MILESTONES_${slug}_${preview ?? ""}`, () => portalService.milestones(slug, preview));
};

/** The first budgets, for Home. Nothing is asked for a client without any. */
export const usePortalBudgets = (limit: number) => {
  const { slug, portal, preview } = usePortal();
  return useSWR(
    portal.sections.includes("budget") ? `PORTAL_BUDGETS_HOME_${slug}_${limit}_${preview ?? ""}` : null,
    () => portalService.budgets(slug, 0, limit, preview)
  );
};

export const usePortalItem = (itemId: string) => {
  const { slug, preview } = usePortal();
  return useSWR(`PORTAL_ITEM_${itemId}_${preview ?? ""}`, () => portalService.item(slug, itemId, preview), {
    // The team may answer while the page is open
    refreshInterval: 60_000,
  });
};

export const usePortalFiles = () => {
  const { slug, preview } = usePortal();
  return useSWR(`PORTAL_FILES_${slug}_${preview ?? ""}`, () => portalService.files(slug, preview));
};
