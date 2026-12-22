/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
// components
import { LogoSpinner } from "@/components/common/logo-spinner";
import { PageHead } from "@/components/core/page-title";
import { WorkspaceLogo } from "@/components/workspace/logo";
// hooks
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { portalService } from "./context";
import { usePortalAccent } from "./use-portal-accent";

/** Where the emailed invitation lands. Works before signing in, because the link names who it's for. */
export const PortalJoin = observer(function PortalJoin(props: { slug: string }) {
  const { slug } = props;
  // refs
  const hasTriedToJoin = useRef(false);
  // states
  const [joinError, setJoinError] = useState<string | undefined>();
  // router
  const router = useAppRouter();
  const token = useSearchParams().get("token") ?? "";
  // store hooks
  const { data: currentUser, fetchCurrentUser, signOut } = useUser();
  // plane hooks
  const { t } = useTranslation();

  const { isLoading: isUserLoading } = useSWR("USER_INFORMATION", () => fetchCurrentUser(), {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const { data: invitation, error } = useSWR(
    token ? `PORTAL_INVITATION_${token}` : null,
    () => portalService.invitation(slug, token),
    { shouldRetryOnError: false, revalidateOnFocus: false }
  );
  usePortalAccent(invitation?.portal.accent_color);

  const canJoin = Boolean(invitation && currentUser?.email?.toLowerCase() === invitation.email.toLowerCase());

  useEffect(() => {
    // Signing in with the invited address was the answer, so there's nothing left to ask
    if (!canJoin || hasTriedToJoin.current) return;
    hasTriedToJoin.current = true;
    const join = async () => {
      try {
        await portalService.join(slug, token);
        await fetchCurrentUser();
        router.replace(`/portal/${slug}/`);
      } catch (e) {
        setJoinError((e as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"));
      }
    };
    void join();
  }, [canJoin, fetchCurrentUser, router, slug, t, token]);

  if (!token || error || joinError)
    return (
      <div className="flex size-full items-center justify-center px-4">
        <EmptyStateDetailed
          align="center"
          assetKey="invalid-link"
          title={t("client_portal.join.invalid_title")}
          description={joinError ?? t("client_portal.join.invalid_description")}
          actions={[
            {
              label: t("client_portal.join.open_portal"),
              variant: "primary",
              onClick: () => router.push(`/portal/${slug}/`),
            },
          ]}
        />
      </div>
    );

  if (!invitation || isUserLoading || canJoin)
    return (
      <div className="relative flex size-full items-center justify-center">
        <LogoSpinner />
      </div>
    );

  const { portal, company_name, email } = invitation;
  const nextPath = `/portal/${slug}/join/?token=${token}`;
  const signInUrl = `/?next_path=${encodeURIComponent(nextPath)}&email=${encodeURIComponent(email)}`;

  return (
    <div className="flex size-full items-center justify-center overflow-y-auto px-4 py-8">
      <PageHead title={portal.name} />
      <div className="flex w-full max-w-[400px] flex-col items-center gap-6 rounded-xl border border-subtle bg-surface-1 px-6 py-8 text-center">
        <WorkspaceLogo logo={portal.logo_url} name={portal.name} classNames="size-12 text-h4-semibold" />
        <div className="flex flex-col gap-2">
          <h1 className="text-h4-semibold text-primary">{t("client_portal.join.title", { portal: portal.name })}</h1>
          <p className="text-body-sm-regular text-tertiary">
            {t("client_portal.join.description", { company: company_name })}
          </p>
        </div>
        {currentUser?.id ? (
          <>
            <p className="text-body-xs-regular text-secondary">
              {t("client_portal.join.other_account", { invited: email, current: currentUser.email ?? "" })}
            </p>
            <Button
              variant="primary"
              size="lg"
              stretch="full"
              label={t("client_portal.join.switch_account", { email })}
              onClick={() => void signOut().then(() => router.push(signInUrl))}
            />
          </>
        ) : (
          <Button
            variant="primary"
            size="lg"
            stretch="full"
            label={t("client_portal.join.continue", { email })}
            onClick={() => router.push(signInUrl)}
          />
        )}
      </div>
    </div>
  );
});
