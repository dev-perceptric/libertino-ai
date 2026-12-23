/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useEffect } from "react";
import { observer } from "mobx-react";
import { usePathname, useSearchParams } from "next/navigation";
import useSWR from "swr";
// plane imports
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalRefusal } from "@plane/types";
// components
import { LogoSpinner } from "@/components/common/logo-spinner";
// hooks
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { PortalProvider, portalService } from "./context";
import { PortalShell } from "./shell";
import { usePortalAccent } from "./use-portal-accent";

function PortalLoader() {
  return (
    <div className="relative flex size-full items-center justify-center">
      <LogoSpinner />
    </div>
  );
}

/** Signs the visitor in when needed, then opens the portal. Clients skip onboarding, they have no workspace. */
export const PortalRoot = observer(function PortalRoot(props: { slug: string; children: ReactNode }) {
  const { slug, children } = props;
  // router
  const router = useAppRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const preview = searchParams.get("preview") ?? undefined;
  // store hooks
  const { data: currentUser, fetchCurrentUser, signOut } = useUser();
  // plane hooks
  const { t } = useTranslation();

  const { isLoading: isUserLoading } = useSWR("USER_INFORMATION", () => fetchCurrentUser(), {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const {
    data: portal,
    error,
    isLoading,
    mutate,
  } = useSWR(currentUser?.id ? `PORTAL_${slug}_${preview ?? ""}` : null, () => portalService.portal(slug, preview), {
    shouldRetryOnError: false,
  });
  usePortalAccent(portal?.accent_color);

  const isSignedOut = !isUserLoading && !currentUser?.id;
  useEffect(() => {
    if (isSignedOut) router.replace(`/?next_path=${encodeURIComponent(pathname)}`);
  }, [isSignedOut, pathname, router]);

  if (portal)
    return (
      <PortalProvider slug={slug} portal={portal} preview={preview}>
        <PortalShell>{children}</PortalShell>
      </PortalProvider>
    );

  if (!error || isLoading) return <PortalLoader />;

  const { closed_for: client, workspace_name: workspace = "" } = (error as TPortalRefusal | undefined) ?? {};

  return (
    <div className="flex size-full items-center justify-center px-4">
      <EmptyStateDetailed
        align="center"
        assetKey="invalid-link"
        title={client ? t("client_portal.no_access.closed_title", { client }) : t("client_portal.no_access.title")}
        description={
          client
            ? t("client_portal.no_access.closed_description", { workspace })
            : t("client_portal.no_access.description", { email: currentUser?.email ?? "" })
        }
        actions={[
          { label: t("client_portal.common.retry"), variant: "primary", onClick: () => void mutate() },
          {
            label: t("client_portal.no_access.switch_account"),
            variant: "secondary",
            onClick: () => void signOut(),
          },
        ]}
      />
    </div>
  );
});
