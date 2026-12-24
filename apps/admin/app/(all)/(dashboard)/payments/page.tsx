/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Skeleton } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
// components
import { PageWrapper } from "@/components/common/page-wrapper";
// hooks
import { useInstance } from "@/hooks/store";
// types
import type { Route } from "./+types/page";
// local
import { InstancePaymentsForm } from "./form";

const InstancePaymentsPage = observer(function InstancePaymentsPage(_props: Route.ComponentProps) {
  // hooks
  const { t } = useTranslation();
  // store
  const { fetchInstanceConfigurations, instanceConfigurations, formattedConfig } = useInstance();

  useSWR("INSTANCE_CONFIGURATIONS", () => fetchInstanceConfigurations());

  return (
    <PageWrapper
      header={{
        title: t("payments.server.title"),
        description: t("payments.server.description"),
      }}
    >
      {formattedConfig ? (
        <InstancePaymentsForm
          keys={formattedConfig.STRIPE_KEYS === "own" ? "own" : "connect"}
          filledIn={(instanceConfigurations ?? []).flatMap(({ key, is_filled_in }) => (is_filled_in ? [key] : []))}
        />
      ) : (
        <Skeleton className="space-y-8">
          <Skeleton.Item height="90px" width="60%" />
          <Skeleton.Item height="50px" width="60%" />
          <Skeleton.Item height="50px" width="60%" />
        </Skeleton>
      )}
    </PageWrapper>
  );
});

// i18n-ignore: tab titles are set outside React, in English on every page of this admin app
export const meta: Route.MetaFunction = () => [{ title: "Payments Settings - God Mode" }];

export default InstancePaymentsPage;
