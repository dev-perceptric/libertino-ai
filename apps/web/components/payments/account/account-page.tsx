/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
// plane imports
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { useTranslation } from "@plane/i18n";
import type { TPaymentAccount } from "@plane/types";
// components
import { SettingsBox } from "@/components/billing-settings/section";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useShowProblem } from "@/components/invoices/helper";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { paymentsService, usePaymentAccount } from "@/hooks/use-payments";
import { useReloadHistory } from "@/hooks/use-record-activity";
// local imports
import { ConnectCard } from "./connect-card";
import { cameFromSetup } from "./from-setup";
import { StateCard } from "./state-card";

const RECORD_TYPE = "payment_account";

/** Connect Stripe, see how it stands, and stop. For admins. */
export function AccountPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isOpening, setIsOpening] = useState(false);
  const [isLooking, setIsLooking] = useState(false);
  // refs
  const handled = useRef(false);
  // router
  const router = useRouter();
  const searchParams = useSearchParams();
  // hooks
  const { t } = useTranslation();
  const showProblem = useShowProblem();
  const { data: account, error, mutate } = usePaymentAccount(workspaceSlug);
  // derived values
  const isBack = searchParams.has("returned");
  const isExpired = searchParams.has("again");
  const isLoaded = Boolean(account);

  const reloadHistory = useReloadHistory(workspaceSlug, RECORD_TYPE, account?.history_id ?? "");

  const show = useCallback(
    (next: TPaymentAccount) => {
      void mutate(next, { revalidate: false });
      void reloadHistory();
    },
    [mutate, reloadHistory]
  );

  const open = useCallback(async () => {
    setIsOpening(true);
    try {
      const { url } = await paymentsService.connect(workspaceSlug);
      // The button stays busy until Stripe is there
      if (url) return window.location.assign(url);
      await mutate();
      void reloadHistory();
    } catch (problem) {
      showProblem(problem, t("payments.account.failed"));
    }
    setIsOpening(false);
  }, [workspaceSlug, mutate, reloadHistory, showProblem, t]);

  const look = useCallback(async () => {
    setIsLooking(true);
    try {
      show(await paymentsService.checkAccount(workspaceSlug));
    } catch (problem) {
      showProblem(problem, t("payments.account.failed"));
    }
    setIsLooking(false);
    // They were in the middle of the first questions
    if (cameFromSetup(workspaceSlug)) router.replace(`/${workspaceSlug}/settings/billing/?setup=next`);
  }, [workspaceSlug, router, show, showProblem, t]);

  // Stripe sent them back here. Once, also when they reload the page
  useEffect(() => {
    if (!isLoaded || handled.current || !(isBack || isExpired)) return;
    handled.current = true;
    router.replace(`/${workspaceSlug}/settings/online-payments/`);
    void (isExpired ? open() : look());
  }, [isLoaded, isBack, isExpired, router, workspaceSlug, open, look]);

  const renderContent = () => {
    if (!account) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    const { state } = account;
    if (state)
      return (
        <StateCard
          workspaceSlug={workspaceSlug}
          account={{ ...account, state }}
          isOpening={isOpening}
          onGoOn={() => void open()}
          onChange={show}
        />
      );
    if (account.is_offered)
      return <ConnectCard hasOwnKeys={account.keys === "own"} isOpening={isOpening} onConnect={() => void open()} />;
    return (
      <SettingsBox title={t("payments.account.not_offered_title")} description={t("payments.account.not_offered")}>
        <div className="flex flex-col gap-1">
          <p className="text-body-xs-medium text-primary">{t("payments.account.for_admin")}</p>
          <p className="text-body-xs-regular text-secondary">{t("payments.account.for_admin_keys")}</p>
        </div>
      </SettingsBox>
    );
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="online-payments" description={t("payments.account.description")}>
      <div role="status" className="contents">
        {isLooking && (
          <p className="animate-pulse text-body-xs-regular text-secondary motion-reduce:animate-none">
            {t("payments.account.looking")}
          </p>
        )}
      </div>
      {renderContent()}
      {account?.history_id && (
        <div className="rounded-lg border border-subtle p-4">
          <Collapsible trigger={t("record_activity.title")}>
            <RecordActivityList
              workspaceSlug={workspaceSlug}
              recordType={RECORD_TYPE}
              recordId={account.history_id}
              fieldLabel={() => t("payments.account.title")}
            />
          </Collapsible>
        </div>
      )}
    </WorkspaceSettingsPageFrame>
  );
}
