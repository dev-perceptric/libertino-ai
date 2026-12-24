/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { HomeOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalItem } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import { PageHead } from "@/components/core/page-title";
import { PortalPaymentPlans } from "@/components/payments/client/payment-plans";
import { AcceptedNotice } from "@/components/proposals/portal/accepted";
import { useOpenProposals } from "@/components/proposals/portal/use-portal-proposals";
import { OpenProposals } from "@/components/proposals/portal/waiting";
// local imports
import { PortalBudgetCards } from "./budget-card";
import { usePortal, usePortalItems, usePortalMilestones } from "./context";
import { DueInvoices } from "./due-invoices";
import { PortalHeader } from "./header";
import { PortalItemList } from "./item-list";
import { LatestReport } from "./latest-report";
import { PortalListLoader, PortalLoadError } from "./load-states";
import { PortalMilestonesSection } from "./milestones";
import { NewRequestButton } from "./new-request-button";
import { PortalUpdates } from "./updates";

const RECENT_COUNT = 5;

function HomeSection(props: { title: string; items: TPortalItem[]; showAll?: boolean; children?: ReactNode }) {
  const { title, items, showAll, children } = props;
  // hooks
  const { getPath } = usePortal();
  const { t } = useTranslation();

  if (items.length === 0 && !children) return null;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-body-sm-semibold text-tertiary">{title}</h2>
        {showAll && (
          <AnchorButton
            variant="secondary"
            size="sm"
            label={t("client_portal.home.see_all")}
            render={<Link href={getPath("requests")} />}
          />
        )}
      </div>
      {children}
      {items.length > 0 && <PortalItemList items={items} />}
    </section>
  );
}

export function PortalHome() {
  // hooks
  const { portal, preview, isTheirsToAnswer } = usePortal();
  const { data: items, error, mutate } = usePortalItems();
  const { data: milestones, error: milestonesError } = usePortalMilestones();
  const proposals = useOpenProposals();
  const { t } = useTranslation();
  // derived values
  const firstName = portal.user.name.split(" ")[0];
  const waiting =
    items?.filter((item) => item.status === "needs_review" && !item.is_closed && isTheirsToAnswer(item)) ?? [];
  const others = items?.filter((item) => !waiting.includes(item)) ?? [];
  const hasProposals = Boolean(proposals.waiting?.length || proposals.others?.length);
  const isLoading = (!items && !error) || (!milestones && !milestonesError) || (!proposals.waiting && !proposals.error);

  return (
    <>
      <PageHead title={portal.name} />
      <PortalHeader
        icon={<HomeOutline className="size-4 text-tertiary" />}
        label={t("client_portal.home.title")}
        action={<NewRequestButton />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
        <div className="mx-auto flex w-full max-w-[750px] flex-col gap-8">
          <div className="flex flex-col gap-1">
            <h1 className="text-h4-semibold text-primary">
              {preview || !firstName
                ? t("client_portal.home.greeting_plain")
                : t("client_portal.home.greeting", { name: firstName })}
            </h1>
            <p className="text-body-sm-regular whitespace-pre-wrap text-tertiary">
              {portal.welcome_message || t("client_portal.home.default_message", { portal: portal.name })}
            </p>
          </div>
          {/* Home starts with what someone has to do, and so with what waits for their answer */}
          {!isLoading && (
            <HomeSection title={t("client_portal.home.waiting_for_you")} items={waiting}>
              {proposals.waiting?.length ? <OpenProposals proposals={proposals.waiting} /> : undefined}
            </HomeSection>
          )}
          <DueInvoices />
          <LatestReport />
          <AcceptedNotice />
          {!isLoading && (
            <HomeSection title={t("proposals.title")} items={[]}>
              {proposals.others?.length ? <OpenProposals proposals={proposals.others} /> : undefined}
            </HomeSection>
          )}
          {/* With invoices, it's next to them */}
          {!portal.sections.includes("invoices") && <PortalPaymentPlans />}
          <PortalUpdates />
          {isLoading ? (
            <PortalListLoader />
          ) : (
            <>
              {!proposals.waiting && (
                <LoadErrorRow title={t("proposals.team.load_failed")} onRetry={() => void proposals.reload()} />
              )}
              <PortalMilestonesSection />
              <PortalBudgetCards />
              <HomeSection
                title={t("client_portal.home.recent")}
                items={others.slice(0, RECENT_COUNT)}
                showAll={others.length > RECENT_COUNT}
              />
              {!items && <PortalLoadError onRetry={() => void mutate()} />}
              {items?.length === 0 && !hasProposals && (
                <EmptyStateCompact
                  assetKey="work-item"
                  title={t("client_portal.requests.empty_title")}
                  description={t("client_portal.requests.empty_description")}
                  customButton={<NewRequestButton />}
                  rootClassName="rounded-lg border border-subtle py-10"
                />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
